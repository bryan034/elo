def analytics_default(profile: dict | None) -> bool:
    """Analytics starts on, except for students who said they are in secondary school."""
    return not (profile and profile.get("occupational_status") == "student"
                and profile.get("school_category") == "secondary")


def present_privacy(account: dict, profile: dict | None) -> dict:
    choice = account.get("analytics_enabled")
    return {"analytics_enabled": analytics_default(profile) if choice is None else choice,
            "analytics_chosen": choice is not None,
            "marketing_emails": account.get("marketing_emails", False)}
