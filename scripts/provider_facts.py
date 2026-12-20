"""Provider-level facts joined onto cash-price rows, from a read-only extract of the approved fact sheet.

Names follow the v2 schema draft: hsa_fsa_eligible and consult_mode (provider_commercial_profiles),
states (fact_kind 'states'). The sheet statements are kept verbatim; no state list is derived.
Only weight-loss facts are joined, because the cash-price snapshot is weight loss only.
A fact is used only when it is APPROVED, SOURCE_VERIFIED and has no open conflict. Otherwise the fields stay
blank and a flag says why. Superseded earlier rows (named in a later row's note) are not used.
"""

WL_STATES_ROWS = {
    "Hims": 107, "Hers": 230, "Ro": 241, "PlushCare": 553, "DudeMeds": 563, "Peter MD": 567,
    "Maximus": 574, "CoreAge Rx": 581, "GoodLife Health": 586, "LifeMD": 592, "TMates": 599,
}
WL_FSA_ROWS = {"WeightWatchers Clinic": 173, "Ro": 235, "Hers": 434, "Hims": 451}
WL_VIDEO_ROWS = {"Hims": 123, "Hers": 216}

# hsa_fsa_eligible enum in v2: yes, no, partial, reimbursement_only, unknown.
# Only set where the statement itself says it; otherwise 'unknown' with the statement kept in the note.
HSA_FSA_VALUE = {
    451: "partial",            # medication fee eligible; membership fee not eligible
    173: "reimbursement_only", # may be reimbursable with receipt; cannot use card at checkout
    235: "reimbursement_only", # does not accept cards; receipt may be submitted
    434: "unknown",            # Conflict? YES
}
# consult_mode enum in v2: async, video, audio, phone, mixed, state_dependent, unknown.
CONSULT_VALUE = {123: "state_dependent", 216: "state_dependent"}

# Fact QA v1.3 (F4): fixed public labels instead of the sheet field names.
STATES_LABEL = {
    "Hims": "State availability", "Hers": "State availability", "Ro": "State availability",
    "PlushCare": "States served", "DudeMeds": "States not served", "Peter MD": "States not served",
    "Maximus": "States not served", "CoreAge Rx": "States served", "GoodLife Health": "States served",
    "LifeMD": "States served", "TMates": "States served",
}

# Fact QA v1.3 (F5): researcher commentary and physician names are removed from the states text.
# Each entry is (text to remove, replacement). The provider wording itself is kept.
# CoreAge Rx is cut at the end of its first sentence instead (see provider_facts).
STATES_TRIM = {
    "Ro": [("; no public all-50-states guarantee or enumerated list found on checked pages", "")],
    "TMates": [(" No complete include/exclude list is published on the weight-loss or semaglutide pages.", "")],
}

# Fact QA v1.3 (F6): what the FSA/HSA statement covers.
HSA_FSA_SCOPE = {
    173: "membership only (not medication)",
    235: "not stated",
    451: "medication fee eligible; membership fee not eligible",
}

# Fact QA v1.3 (N1): a related statement exists but does not state the consult requirement.
CONSULT_NOT_CLASSIFIED = {"Mochi Health"}


def _usable(row):
    if row is None:
        return False, "not_published"
    if row.get("ApprovalStatus") != "APPROVED" or row.get("Status") != "SOURCE_VERIFIED":
        return False, "not_verified"
    if row.get("Conflict?") == "YES":
        return False, "conflict"
    if "SUPERSEDED" in (row.get("Notes") or ""):
        return False, "superseded"
    return True, ""


def provider_facts(provider, af_by_row):
    out = {
        "states_served": "", "states_served_label": "", "states_served_source_url": "", "states_served_last_checked": "",
        "states_served_flag": "",
        "hsa_fsa_eligible": "unknown", "hsa_fsa_note": "", "hsa_fsa_scope": "", "hsa_fsa_source_url": "", "hsa_fsa_last_checked": "", "hsa_fsa_flag": "",
        "consult_mode": "unknown", "video_visit_required_statement": "", "consult_mode_source_url": "",
        "consult_mode_last_checked": "", "consult_mode_flag": "",
    }
    r = af_by_row.get(WL_STATES_ROWS.get(provider))
    ok, why = _usable(r)
    if ok:
        value = r["Value"]
        if provider == "CoreAge Rx" and ". In California" in value:
            # Drop the sentence that names physicians, and everything after it, without listing it here.
            value = value.split(". In California")[0] + "."
        for before, after in STATES_TRIM.get(provider, []):
            assert before in value, (provider, before)
            value = value.replace(before, after)
        out.update(states_served=value.strip(), states_served_label=STATES_LABEL[provider], states_served_source_url=r["Source URL"],
                   states_served_last_checked=r["Last Checked"])
        if r.get("Conflicting Value"):
            out["states_served_flag"] = "resolved_conflict_recorded"
    else:
        out["states_served_flag"] = why

    r = af_by_row.get(WL_FSA_ROWS.get(provider))
    ok, why = _usable(r)
    if ok:
        out.update(hsa_fsa_eligible=HSA_FSA_VALUE.get(r["af_row"], "unknown"), hsa_fsa_note=r["Value"],
                   hsa_fsa_source_url=r["Source URL"], hsa_fsa_last_checked=r["Last Checked"],
                   hsa_fsa_scope=HSA_FSA_SCOPE.get(r["af_row"], ""))
    else:
        out["hsa_fsa_flag"] = why
        # Fact QA v1.3 (B3): a row with an open conflict is not served, not even as a note.

    r = af_by_row.get(WL_VIDEO_ROWS.get(provider))
    ok, why = _usable(r)
    if ok:
        out.update(consult_mode=CONSULT_VALUE.get(r["af_row"], "unknown"), video_visit_required_statement=r["Value"],
                   consult_mode_source_url=r["Source URL"], consult_mode_last_checked=r["Last Checked"])
    else:
        out["consult_mode_flag"] = "not_classified" if (why == "not_published" and provider in CONSULT_NOT_CLASSIFIED) else why
    return out
