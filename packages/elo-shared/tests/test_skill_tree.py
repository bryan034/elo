import pytest
from elo_shared.skill_tree import (gap_priority, priority_points, rolled_level, rolled_target, sub_skill_target, tier_points, weights)


def test_importance_sets_each_sub_skill_share():
    assert weights(['essential', 'important', 'important', 'supporting']) == [0.375, 0.25, 0.25, 0.125]
    assert weights([]) == []


def test_skill_tier_sets_its_share_of_the_group():
    assert [tier_points(t) for t in ('core', 'supporting', 'peripheral', None)] == [3, 2, 1, 2]


def test_skill_priority_sets_its_share_when_the_goal_snapshot_has_no_points():
    assert [priority_points(p) for p in ('required', 'preferred', 'suggested', 'unspecified', None)] == [3, 2, 1, 1, 1]


@pytest.mark.parametrize('target, importance, expected', [(6, 'essential', 6), (6, 'important', 5), (6, 'supporting', 4), (4, 'supporting', 3), (3, 'important', 3), (3, 'supporting', 3), (2, 'supporting', 2), (1, 'supporting', 1), (10, 'essential', 10)])
def test_sub_skill_targets_step_down_by_importance(target, importance, expected):
    assert sub_skill_target(target, importance) == expected


def test_unrated_sub_skills_count_as_zero_once_one_is_rated():
    subs = [{'importance': 'essential', 'level': 6}, {'importance': 'important', 'level': 4},
            {'importance': 'important', 'level': 4}, {'importance': 'supporting', 'level': None}]
    assert rolled_level(subs) == 4.25
    assert rolled_level([{'importance': 'essential', 'level': None}]) is None


def test_rolled_target_needs_every_target():
    subs = [{'importance': 'essential', 'target': 6}, {'importance': 'supporting', 'target': 4}]
    assert rolled_target(subs) == 5.5
    assert rolled_target([{'importance': 'essential', 'target': None}]) is None
    assert rolled_target([]) is None


def test_gap_priority_is_weight_times_missing_levels():
    assert gap_priority({'target': 6, 'level': 3}, 0.25) == 0.75
    assert gap_priority({'target': 6, 'level': None}, 0.5) == 3.0
    assert gap_priority({'target': 6, 'level': 7}, 0.5) == 0.0
