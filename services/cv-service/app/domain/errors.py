from elo_shared.plans import PREMIUM_REQUIRED


class CvError(Exception):
    def __init__(self, detail, status=422):
        super().__init__(detail)
        self.detail, self.status = detail, status


class Conflict(CvError):
    def __init__(self, detail='This was updated somewhere else. Refresh to see the latest, then try again.'):
        super().__init__(detail, 409)


class Missing(CvError):
    def __init__(self): super().__init__('This CV or operation was not found.', 404)


class PremiumRequired(CvError):
    code = PREMIUM_REQUIRED

    def __init__(self):
        super().__init__('Resupplying a saved CV file is part of elo Premium.', 402)


class IdentityNumberFound(CvError):
    code = 'identity_number'

    def __init__(self):
        super().__init__('Your CV contains an NRIC or FIN number. Remove it, save a new copy and upload that instead.', 422)


class MonthlyUploadLimit(CvError):
    code = 'cv_monthly_allowance'

    def __init__(self):
        super().__init__('Free accounts can upload one CV per Singapore calendar month. Try again next month.', 429)
