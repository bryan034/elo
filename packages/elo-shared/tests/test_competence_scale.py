from elo_shared.competence_scale import clamp_level, next_step, practised_level


def test_decimal_levels_and_completed_task_points():
    assessed = clamp_level(6.74)
    assert assessed == 6.7
    assert practised_level(assessed, 0.24) == 6.94
    assert practised_level(assessed, 0) == 6.7
    assert practised_level(None, 0.15) == 1.15
    assert practised_level(9.9, 0.25) == 10


def test_next_step_tracks_the_current_whole_level():
    message = 'Explain how FastAPI resolves dependencies in a request.'
    before = next_step(6.7, message)
    assert before == {'level': 7, 'message': message}
    assert next_step(6.95, message, judged_level=6.7) == before
    after = next_step(7.1, message, judged_level=6.7)
    assert after['level'] == 8
    assert after['message'] != message
    assert next_step(10, message) is None
    assert next_step(0) is None
    assert next_step(None) is None
