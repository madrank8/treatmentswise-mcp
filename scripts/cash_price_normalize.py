"""Deterministic normalization of cash-price rows, aligned with the v2 schema draft.

Field names and enums follow price_offers / tw_api.price_offers in v2-schema.sql:
  amount_usd, amount_is_from, amount_max_cents, unit (price_unit), price_phase,
  component_type, term_months, is_calculated, normalization_status.
Rules (see data/README-build.md):
  * Nothing is computed or guessed. A number is used only when it is written in the row text.
  * One explicit USD amount -> amount_usd. "From" / "Starting at" / "As low as" -> amount_is_from = true.
  * A range "$a-$b" -> amount_usd = a, amount_max_cents = b * 100 (v2: amount_max_cents is for ranges).
  * Several amounts (tiers, schedules, "then" prices) -> all amount fields null, needs_review.
  * Blank text, no dollar amount, approximate amounts, discounts, item values and copays -> null.
  * Calculated totals: the leading figure before "(" is the total (v2: a calculated total is used as-is
    and never added to its parts). Several totals -> null.
  * unit comes only from words in the text (or, for calculated first-month totals, billing_period
    "first-month"). Otherwise unit = "unknown". A unit outside the v2 enum keeps unit = "unknown".
  * price_phase is set only when the text or billing_period states it; otherwise null.
  * Fact QA v1.3 (B4): amount_usd, amount_is_from and amount_max_cents are served only when
    normalization_status is auto or reviewed. On needs_review rows they are null.
  * Fact QA v1.3 (F1): a row with PriceType EFFECTIVE_MONTHLY, MANUFACTURER_PROMO or INTRO_PROMO, or
    whose plan says "limited-time" or "manufacturer offer", is never auto.
  * Fact QA v1.3 (F2): every "month 1 total" row gets price_phase intro and unit per_month. None of
    them is reviewed yet, so all of them are needs_review (amounts null).
  * Fact QA v1.3 (F3): amount_scope says what the price covers.
"""
import re

PRICE_UNITS = ("per_month", "per_term", "one_time", "per_fill", "per_dose", "per_visit", "per_supply", "unknown")
PRICE_PHASES = ("standard", "intro", "renewal", "promo", "manufacturer_promo", "prepaid", "historical")
NORMALIZATION_STATUSES = ("auto", "reviewed", "needs_review", "not_normalizable")

MONEY = re.compile(r"\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?")
RANGE = re.compile(r"\$\s?(\d[\d,]*(?:\.\d{1,2})?)\s*[\u2013\u2014-]\s*\$?(\d[\d,]*(?:\.\d{1,2})?)")
LOWER_BOUND = re.compile(r"\b(from|starting at|starts at|as low as)\b", re.I)
APPROX = re.compile(r"\b(about|around|approximately|usually)\b", re.I)
FREE_OR_INCLUDED = re.compile(r"free|no membership fee|included|no extra cost", re.I)

UNIT_PATTERNS = [
    ("per_supply", re.compile(r"\bper vial \(one month\)", re.I)),
    ("per_month", re.compile(r"(/\s?mo\b|/\s?month\b|\bper month\b|\ba month\b|\bmonthly price\b)", re.I)),
    ("per_visit", re.compile(r"\bper additional medical consult\b", re.I)),
]

# Rows a regex cannot decide safely. Amounts stay null; the reason is recorded.
AMOUNT_SCOPES = ("medication_only", "membership_only", "all_in", "calculated_total", "fee", "unknown")
CONDITIONAL_PRICE_TYPES = ("EFFECTIVE_MONTHLY", "MANUFACTURER_PROMO", "INTRO_PROMO")
# R2: promo prices whose promo is recorded elsewhere (Ro $199 limited-time Wegovy pen price).
PROMO_ROWS = {
    "TW-CPI-0134": "promo price: $199 is the limited-time Wegovy pen start price (expires 2026-12-31); not reviewed yet",
    "TW-CPI-0146": "promo price: the $199 low end is the limited-time Wegovy pen start price (expires 2026-12-31); not reviewed yet",
}
# Only "sale" (for example a sale banner). "promo" appears in qualifiers of rows whose price is the
# standard price after a promo, so it is not used as a trigger.
SALE = re.compile(r"\bsale\b", re.I)
# R3: scopes QA set by hand.
SCOPE_OVERRIDE = {
    "TW-CPI-0242": "unknown",  # Peter MD prepaid supply total; all-in status not stated
}
MONTH1_TOTAL = re.compile(r"month 1 total", re.I)

MANUAL = {
    "TW-CPI-0210": ("needs_review", "one-time total for a 4-week (28-day) supply; payment type and supply length, no v2 unit stated"),
    "TW-CPI-0212": ("needs_review", "one-time total for a 28-day supply; payment type and supply length, no v2 unit stated"),
    "TW-CPI-0247": ("needs_review", "'Initial visits are $129': per-visit unit is implied, not written"),
    "TW-CPI-0216": ("needs_review", "$299/month after a $598 two-month commitment: two amounts"),
    "TW-CPI-0248": ("not_normalizable", "insurance copay upper bound ('$30 or less'), not a cash price"),
    "TW-CPI-0046": ("needs_review", "'$338/mo (incl. $299 medication + $39 membership)': provider-displayed all-in total with a breakdown"),
}


def _num(text):
    return float(text.replace(",", ""))


def amounts(text):
    return [_num(m.group(1) + (m.group(2) or "")) for m in MONEY.finditer(text)]


def unit_of(text):
    for unit, pattern in UNIT_PATTERNS:
        if pattern.search(text):
            return unit
    return "unknown"


def _blank():
    return {"amount_usd": None, "amount_is_from": False, "amount_max_cents": None, "unit": "unknown",
            "price_phase": None, "normalization_status": "not_normalizable", "normalization_note": ""}


def _phase(text, billing_period, unit):
    t = text.lower()
    bp = (billing_period or "").lower()
    if "first month" in t or "first-month" in bp:
        return "intro"
    return None


def amount_scope_of(row):
    """What the price covers, from price_type, plan_product and the row text. Never guessed beyond these."""
    pt = row.get("price_type") or ""
    pp = row.get("plan_product") or ""
    rid = row.get("record_id")
    text = " ".join([row.get("plan") or "", row.get("advertised_cash_price") or "", row.get("calculated_total") or "",
                     row.get("membership_vs_medication_cost") or "", row.get("price_qualifiers") or "",
                     row.get("inclusions") or ""]).lower()
    # R3: rows whose price_type is NOT_APPLICABLE state no price, so they have no scope.
    if pt == "NOT_APPLICABLE":
        return "unknown"
    if rid in SCOPE_OVERRIDE:
        return SCOPE_OVERRIDE[rid]
    if pt == "CALCULATED":
        return "calculated_total"
    if pt == "ADDITIONAL_FEE":
        return "fee"
    if pt == "ALL_IN":
        return "all_in"
    # R3: all-in markers are tested before medication markers.
    if any(m in text for m in ("all-in", "all in:", "all-inclusive", "all inclusive", "no membership fee",
                               "flat monthly rate", "no separate membership")):
        return "all_in"
    if "includes medication" in text and "membership" not in text:
        return "all_in"
    # R3: a membership row that says the membership is required plus medication is a membership price.
    if pp in ("STANDARD_MEMBERSHIP", "PREPAID_MEMBERSHIP") and "membership" in (row.get("plan") or "").lower() \
            and "+ medication" in text:
        return "membership_only"
    med_markers = ("med-only", "med only", "medication only", "medication-only", "+ membership", "plus membership",
                   "membership required", "membership separate", "membership fee required", "separate med+",
                   "med+ fee required", "membership billed separately", "medication plan")
    if any(m in text for m in med_markers):
        return "medication_only"
    if pp in ("MEDICATION_PLAN", "MEDICATION_BUNDLE") and pt in ("MEDICATION_STARTING", "DOSE_PRICE", "MANUFACTURER_PROMO",
                                                                 "INTRO_PROMO", "PREPAID_TOTAL", "STANDARD_RECURRING"):
        return "medication_only"
    if pt in ("MEDICATION_STARTING", "DOSE_PRICE"):
        return "medication_only"
    if pp in ("STANDARD_MEMBERSHIP", "PREPAID_MEMBERSHIP", "INSURANCE_SUPPORT") and pt in (
            "STANDARD_RECURRING", "INTRO_PROMO", "EFFECTIVE_MONTHLY", "PREPAID_TOTAL"):
        return "membership_only"
    return "unknown"


def _post_rules(row, out):
    rid = row["record_id"]
    plan = row.get("plan") or ""
    pt = row.get("price_type") or ""
    out["amount_scope"] = amount_scope_of(row)
    if MONTH1_TOTAL.search(plan):
        out["price_phase"] = "intro"
        out["unit"] = "per_month"
        if out["normalization_status"] == "auto":
            out["normalization_status"] = "needs_review"
            out["normalization_note"] = (out["normalization_note"] + "; " if out["normalization_note"] else "") + \
                "month 1 total: first-month total, not reviewed yet"
    conditional = pt in CONDITIONAL_PRICE_TYPES or "limited-time" in plan.lower() or "manufacturer offer" in plan.lower()
    if conditional:
        if out["price_phase"] is None:
            if pt == "EFFECTIVE_MONTHLY":
                out["price_phase"] = "prepaid"
            elif pt == "MANUFACTURER_PROMO":
                out["price_phase"] = "manufacturer_promo"
            elif pt == "INTRO_PROMO":
                out["price_phase"] = "intro"
            elif "manufacturer offer" in plan.lower():
                out["price_phase"] = "manufacturer_promo"
            else:
                out["price_phase"] = "promo"
        if out["normalization_status"] == "auto":
            out["normalization_status"] = "needs_review"
            out["normalization_note"] = (out["normalization_note"] + "; " if out["normalization_note"] else "") + \
                "conditional price (promo, limited-time, manufacturer offer or commitment); not reviewed yet"
    rid = row.get("record_id")
    promo_note = PROMO_ROWS.get(rid)
    if promo_note is None and out["normalization_status"] == "auto" and SALE.search(row.get("price_qualifiers") or ""):
        promo_note = "promo price (price_qualifiers mention a sale); not reviewed yet"
    if promo_note is not None:
        if out["price_phase"] is None:
            out["price_phase"] = "promo"
        if out["normalization_status"] == "auto":
            out["normalization_status"] = "needs_review"
            out["normalization_note"] = (out["normalization_note"] + "; " if out["normalization_note"] else "") + promo_note
    # R6: a row with an open conflict is never served with an auto amount.
    if row.get("conflict") == "YES" and out["normalization_status"] == "auto":
        out["normalization_status"] = "needs_review"
        out["normalization_note"] = (out["normalization_note"] + "; " if out["normalization_note"] else "") + \
            "row records a conflict; amount not served until reviewed"
    if out["normalization_status"] not in ("auto", "reviewed"):
        out["amount_usd"] = None
        out["amount_is_from"] = False
        out["amount_max_cents"] = None
    return out


def normalize_row(row):
    return _post_rules(row, _normalize_row(row))


def _normalize_row(row):
    rid = row["record_id"]
    adv = (row.get("advertised_cash_price") or "").strip()
    calc = (row.get("calculated_total") or "").strip()
    bp = row.get("billing_period") or ""
    calculated = row.get("is_calculated") == "yes"
    text = adv if adv else calc
    out = _blank()
    out["is_calculated"] = calculated
    out["amount_source_column"] = "advertised_cash_price" if adv else ("calculated_total" if calc else None)

    if rid in MANUAL:
        status, note = MANUAL[rid]
        out.update(normalization_status=status, normalization_note=note)
        return out
    if not text:
        out.update(normalization_note="no price text")
        return out

    if calculated and not adv:
        # Calculated total: leading figure before the breakdown in parentheses.
        lead = text.split("(")[0]
        parts = [p for p in text.split(";") if amounts(p)]
        la = amounts(lead)
        if len(parts) > 1 or len(la) != 1:
            out.update(normalization_status="needs_review", normalization_note="calculated row with several totals")
            return out
        unit = unit_of(lead)
        phase = None
        if unit == "unknown" and bp.strip().lower() == "first-month":
            unit, phase = "per_month", "intro"
        elif "first month" in lead.lower():
            phase = "intro"
        out.update(amount_usd=la[0], amount_is_from=bool(LOWER_BOUND.search(lead)), unit=unit,
                   price_phase=phase, normalization_status="auto" if unit != "unknown" else "needs_review",
                   normalization_note="leading total of a calculated row; breakdown not counted separately"
                   + ("" if unit != "unknown" else "; billing unit not stated"))
        return out

    amts = amounts(text)
    if not amts:
        out.update(normalization_note="no dollar amount" + (" (free or included)" if FREE_OR_INCLUDED.search(text) else ""))
        return out
    if APPROX.search(text):
        out.update(normalization_status="needs_review", normalization_note="approximate amount")
        return out
    rng = RANGE.search(text)
    if rng:
        inside = amounts(rng.group(0))
        if len(amts) == 2 and len(inside) == 2:
            lo, hi = inside
            out.update(amount_usd=lo, amount_max_cents=int(round(hi * 100)), amount_is_from=bool(LOWER_BOUND.search(text)),
                       unit=unit_of(text), price_phase=_phase(text, bp, None), normalization_status="auto",
                       normalization_note="range: amount_usd is the low end, amount_max_cents the high end")
            return out
        out.update(normalization_status="needs_review", normalization_note="several amounts, including a range")
        return out
    if len(amts) > 1:
        out.update(normalization_status="needs_review", normalization_note="several amounts (tiers, schedule or conditions)")
        return out
    unit = unit_of(text)
    out.update(amount_usd=amts[0], amount_is_from=bool(LOWER_BOUND.search(text)), unit=unit,
               price_phase=_phase(text, bp, unit),
               normalization_status="auto" if unit != "unknown" else "needs_review",
               normalization_note="" if unit != "unknown" else "one amount, billing unit not stated")
    return out
