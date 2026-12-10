"""Keep what a rejected model output got right."""
import json

from pydantic import TypeAdapter, ValidationError

LEFT_OUT_CODES = frozenset({'model_output', 'model_provider', 'model_timeout', 'model_context'})


def left_out(error):
    """Whether a model failure that survived its automatic retry should leave its piece out rather than fail the run."""
    return getattr(error, 'code', None) in LEFT_OUT_CODES


def keep_valid_items(schema, content, fields):
    """`schema` validated from JSON `content` after dropping the items of the list `fields` that fail on their own.

    Returns `(instance, dropped)`, where `dropped` maps each field to its raw rejected items, or `(None, {})` when
    the content is not a JSON object or the output still fails without those items.
    """
    try:
        data = json.loads(content)
    except (TypeError, ValueError):
        return None, {}
    if not isinstance(data, dict):
        return None, {}
    dropped = {}
    for field in fields:
        items = data.get(field)
        if not isinstance(items, list) or field not in schema.model_fields:
            continue
        adapter = TypeAdapter(schema.model_fields[field].annotation)
        kept = []
        for item in items:
            try:
                adapter.validate_json(json.dumps([item]))
            except ValidationError:
                dropped.setdefault(field, []).append(item)
                continue
            kept.append(item)
        data[field] = kept
    try:
        return schema.model_validate_json(json.dumps(data)), dropped
    except ValidationError:
        return None, {}
