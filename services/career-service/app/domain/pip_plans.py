FREE = (
    'Get started with elo Free. Set one new career goal, upload one CV and take three Check yourself quizzes each month. '
    'You can also apply to become an expert. Build one roadmap with two starter weeks, then get one week token a month starting the month after you join.'
)
PREMIUM = (
    'With elo Premium, switch goals anytime, keep up to three CVs and re-upload whenever you like. '
    'Discover experts matched to your career goal, save profiles, connect and send messages. Coffee chats use separate credits. '
    'Regenerate your roadmap, plan every week right away and take unlimited Check yourself quizzes for SGD 7.99 a month.'
)
FREE_REPLY = FREE + '\n\nWould you like to find out what additional features unlock with Premium?'
PLAN_REPLIES = {'free': FREE_REPLY, 'premium': PREMIUM, 'comparison': FREE + '\n\n' + PREMIUM}
PLAN_FACTS = (
    f'{FREE} {PREMIUM} Premium includes everything in Free. Monthly limits follow Singapore calendar months. '
    'Deleting a CV or goal does not restore the monthly allowance. The second starter week opens after publishing the first. '
    'One token extends access by seven days. Free members can buy extra weeks for SGD 1.99 each. '
    'Manage Stripe subscriptions, payment methods, invoices and cancellation under My profile → Plan and billing.'
)


def plan_reply(question, history):
    if question == 'affirmative' and history:
        last = history[-1]
        if last['role'] == 'pip' and last.get('target') == 'upgrade_premium' and last['content'] == FREE_REPLY:
            return PREMIUM
    return PLAN_REPLIES.get(question)
