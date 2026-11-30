import math

SCALE_VERSION = 'understanding-1-10-v3'
MIN_LEVEL, MAX_LEVEL = 1, 10
MODERATE_LEVEL = 5
PRACTICAL_USE_LEVEL = 3.0
UNEXPLAINED_CEILING = 6.0
MENTION_CEILING = 3.0

ANCHORS = {
    1: 'No understanding: only named, or cannot answer questions about the skill.',
    2: 'Little understanding: heard of or briefly seen; would struggle with most questions.',
    3: 'Basic understanding: knows the vocabulary and basic ideas but cannot proficiently answer most questions on the skill.',
    4: 'Moderate understanding: can explain the main concepts, with gaps.',
    5: 'Moderate understanding: explains the concepts and why they work, with a decent grasp.',
    6: 'Solid moderate understanding: explains concepts and trade-offs and handles follow-up questions on common situations.',
    7: 'Good understanding: eloquently articulates the core concepts and how they connect.',
    8: 'Strong good understanding: articulates core concepts and edge cases clearly and answers probing questions well.',
    9: 'Expert understanding: deep knowledge of the subject, including internals, trade-offs and limits.',
    10: 'Expert understanding at the deepest level: authoritative knowledge that others consult.',
}

NEXT_LEVEL_EXPECTATIONS = {
    2: 'Describe in your own words what the skill is for.',
    3: 'Explain the basic ideas and vocabulary of the skill.',
    4: 'Explain the main concepts, even if some gaps remain.',
    5: 'Explain the main concepts and why they work.',
    6: 'Explain the trade-offs between approaches and answer common follow-up questions.',
    7: 'Explain the core concepts clearly and how they connect to each other.',
    8: 'Explain edge cases as well as the core concepts, and answer probing questions.',
    9: 'Explain how the skill works internally, with its trade-offs and limits.',
    10: 'Explain the subject at the depth of someone others consult about it.',
}

SCALE_TEXT = ('Understanding scale, 1-10. It rates how well the skill is UNDERSTOOD, not whether the person can do the tasks '
              'alone; AI tools can produce work for anyone, so having done or delivered work is not itself understanding. '
              '1-3 = no, little or basic understanding: if questioned, could not proficiently answer most questions on the skill. '
              '4-6 = moderate understanding: enough to explain the concepts, with a decent level of understanding. '
              '7-8 = good understanding: able to eloquently articulate the core concepts. '
              '9-10 = expert understanding with deep knowledge.\n'
              + '\n'.join(f'{level} = {text}' for level, text in ANCHORS.items()))

GRADING_TEXT = ('A person\'s level is a number from 1 to 10 with at most one decimal place, such as 5.5. Use decimals for understanding between two levels. '
                'Understanding of the concepts decides the level, and the level moves both ways: clear, correct explanations of concepts, '
                'reasons, connections, trade-offs or edge cases raise it, in whatever form they are given; confused, incorrect or contradicted '
                'explanations lower it. Choose the level the evidence best supports, neither the harshest nor the most generous reading. '
                'A correct explanation counts in full on its own. Never require a specific example, project, story, outcome, number, personal '
                'contribution, independence, proof of work or length of experience before giving any level, including 7-10. '
                'Experience is only a guideline: duration, frequency, recency, seniority and described use help place the level when little is '
                'explained and may move it slightly within a band, but they never cap a level or stand in for understanding. '
                f'As a guide, described use with nothing explained is about {PRACTICAL_USE_LEVEL:g}, up to {UNEXPLAINED_CEILING:g} when the description itself shows sound '
                f'understanding; a skill that is only named is at most {MENTION_CEILING:g}. '
                'Self-ratings and work explicitly done only by others do not set a level.')

NEXT_STEP_TEXT = ('next_step is one plain sentence, at most 30 words, addressed to the person, saying what understanding would take them to the '
                  'next whole level above theirs on this scale (for 5 or 5.5, level 6). Name the concepts of this skill to be able to explain. '
                  'Never ask for specific examples, projects, outcomes or a length of experience. Null at level 10 or when there is no level.')


def clamp_level(level, ceiling=MAX_LEVEL):
    """A level within the scale, to one decimal place, under an evidence ceiling."""
    return round(max(MIN_LEVEL, min(float(level), ceiling, MAX_LEVEL)), 1)


def practised_level(level, points):
    """A level with the points of completed tasks added. An unrated skill starts from the bottom of the scale."""
    if not points:
        return level
    return round(min(MAX_LEVEL, (MIN_LEVEL if level is None else level) + points), 2)


def next_step(level, message=None, judged_level=None):
    """What reaching the next whole level expects. `message` applies only while `level` has not passed the whole level it was written for."""
    if level is None or not MIN_LEVEL <= level < MAX_LEVEL:
        return None
    target = math.floor(level) + 1
    written_for = level if judged_level is None else judged_level
    if not message or math.floor(written_for) + 1 != target:
        message = NEXT_LEVEL_EXPECTATIONS[target]
    return {'level': target, 'message': message}
