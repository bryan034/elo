"""Which extraction failures retry automatically, and what the model is told about the last one."""

REJECTED_OUTPUT = frozenset({'schema_validation', 'evidence_validation'})
_RETRYABLE = frozenset({'timeout', 'connection_error', 'transport_error'})
_RETRYABLE_PROVIDER_REASONS = frozenset({'rate_limit_or_quota', 'provider_unavailable'})
_GUIDANCE = {
    'schema_validation': 'The output did not match the required schema, even after repair. Fix the listed issues.',
    'evidence_validation': 'The output cited evidence or facts the source did not support, even after repair. Fix the listed issues.',
    'invalid_json': 'The response was not valid JSON. Return only one complete JSON object.',
    'invalid_response': 'The response had an unusable shape. Return only one complete JSON object matching the schema.',
    'incomplete_output': 'The response was cut off before it finished. Use shorter evidence and descriptions so the whole object fits.',
    'response_too_large': 'The response was too large. Use shorter evidence and descriptions and do not repeat content.',
    'timeout': 'The request timed out. Return the complete object without extra commentary.',
    'connection_error': 'The request was interrupted before a response arrived.',
    'transport_error': 'The request was interrupted before a response arrived.',
    'provider_http_error': 'The model provider rejected or could not complete the request.',
}


def should_auto_retry(error):
    category = error.get('failure_category')
    if category == 'provider_http_error':
        return error.get('provider_reason') in _RETRYABLE_PROVIDER_REASONS
    if category == 'model_admission':
        return True
    return category in _RETRYABLE


def failure_for_model(error, issues=()):
    """None when the failure happened before a model could have caused or influenced it."""
    category = error.get('failure_category')
    if category not in _GUIDANCE: return None
    return {'category': category, 'guidance': _GUIDANCE[category], 'issues': list(issues)}
