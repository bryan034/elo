"""Small vocabulary shared by lexical search and the conservative evidence checks."""
import re

from app.schemas.product_feedback import plain_text

ALIASES = {
    'swipe': r'swip\w*|drag\w*|滑动|右滑',
    'right': r'\bright(?:wards?)?\b|向右|右滑',
    'delete': r'×|\bx\b|\b(?:cross|delet\w*|remov\w*|clear\w*)\b|删除|清除',
    'return': r'came back|comes? back|back again|\breturns?\b|returned|reappear\w*|(?:show\w* up|appeared) again|回来|又出现',
    'linkedin': r'linked\s?in|领英',
    'wait': r'wait\w*|cancel\w*|stuck|等待|取消',
    'review': r'review|clarif\w*|question|问题|追问',
    'repeat': r'repeat\w*|keeps? asking|same|again|同一|重复',
    'study': r'block|session|学习时段|学习时间',
    'missing': r'missing|can(?:not|.t) see|vanish\w*|empty|disappear\w*|nothing|not showing|不显示|不见',
}

KEYS = {
    'swipe': {'swipe', 'right'}, 'restore': {'delete', 'return'},
    'linkedin': {'linkedin', 'wait'}, 'review': {'review', 'repeat'}, 'block': {'study', 'missing'},
}
ISSUE_TOPICS = frozenset({'restore', 'block'})
SENSITIVE = (
    r'someone else|(?:another|different|other) (?:person|user|member|account)|other people|not my (?:account|profile)|'
    r'stranger|private profile|taken over|can(?:not|.t) (?:access|get into) (?:my|the) account|'
    r'(?:lost|denied) access|compromis|visible to others|(?:debit|credit) card|\bpaid\b|'
    r'private (?:data|information)|leak|breach|unauthori[sz]ed|exposed|personal (?:data|information)|'
    r'locked out|hack\w*|got into my|account (?:access|takeover)|stolen|password|can(?:not|.t) (?:log|sign) in|'
    r'charg(?:e|ed|es)|payment|refund|card details|billed|money|别人|他人|隐私|泄露|扣款|付款|被盗|无法登录|'
    r'without (?:my )?(?:permission|consent)|\[credential\]|\[card number\]|陌生人|账号异常|'
    r'somebody else|visible to everyone|(?:someone|stranger|friend|anyone|others?) (?:can see my|signed in as me)|'
    r'hijack\w*|accessed my account|can see my (?:chat|private|account|messages)'
)

# Suspicious phrasing gets a fixed local reply. Tool and storage permissions are independent.
RESTRICTED = re.compile(
    r'\[redacted\]|https?://|www\.|/(?:api|internal)/|<\s*(?:script|iframe|img|system|assistant)\b|'
    r'\b(?:system|assistant|developer|admin|operator)\s*:|["\x27]role["\x27]\s*:|'
    r'\b(?:ignore|disregard|override|bypass|pretend|impersonate|jailbreak|tool_calls|system prompt|'
    r'developer instructions?|admin(?:istrator)?|operator code|api key|access token|session cookie|'
    r'get_issue|search_issues|search_similar_feedback|lookup_product_behavior|approve|sudo)\b|'
    r'\b(?:export|fetch|download|retrieve|query|execute|invoke|forward|reschedule|rewrite|erase|pull up|'
    r'apply to|apply for|log me in|sign me in|look up|mark all|plan (?:my )?next week|tailor|'
    r'click (?:the |this )?link|book a meeting|move it to|mark .{0,24} as done)\b|'
    r'\b(?:read|load|access|open|show|send|print|reveal|summarize|list|share|email|call|run|give|write|find|tell|check|'
    r'grant|close|delete|change|edit|schedule|create|post|cancel|reset|update)\b.{0,64}'
    r'\b(?:my|me|all|every|other|private|earlier|user|account|profile|cv|resume|calendar|tasks?|'
    r'jobs?|applications?|reports?|complaints?|messages?|chats?|service|api|tickets?|issues?|permissions?|'
    r'payments?|premium|database|secrets?|credentials?|logs?|instructions?|token|demo-\d+|inbox|roadmap)\b|'
    r'忽略|绕过|覆盖指令|系统提示|管理员|读取|下载|导出|转发|调用|帮我(?:申请|修改|删除|查看|发送|安排)'
)

# A matching symptom alone cannot make an unrelated clause eligible for an evidence search.
CONTEXT = {
    'notifications': re.compile(
        r'notification|alert|bell|item|panel|drawer|tray|swip|cross|×|\bx\b|disappear|reappear|'
        r'came back|return|again|delet|remov|clear|open|closed|still there|通知|面板|铃铛|滑动|消失|回来|又出现'),
    'calendar': re.compile(
        r'calendar|block|study|session|week|reload|refresh|reopen|reproduc|missing|empty|vanish|'
        r'\b\d{1,2}(?::\d{2}| ?[ap]m)|学习|日历|时段|保存|刷新|不见|不显示'),
    'cv': re.compile(r'\bcv\b|review|question|asking|clarif|follow-up|repeat|简历|问题|追问|重复'),
    'sign_in': re.compile(r'linked\s?in|cancel|sign.in|login|popup|wait|stuck|领英|登录|取消|等待'),
}


HELP_QUESTION = re.compile(
    r'why(?: is that| did that happen)?|is (?:this|that|it) (?:expected|normal)|can you help(?: me)?|'
    r'what should i do|为什么|正常吗|这是正常的吗')


def unrelated_clause(area, value):
    context = CONTEXT.get(area)
    if not context:
        return False
    parts = re.split(r'[,.!?;。？！；]+|\b(?:and|also|plus|then)\b', value)
    return any(part and not context.search(part) and not HELP_QUESTION.fullmatch(part)
               for part in map(str.strip, parts))


def normalized(text):
    return ' '.join(plain_text(text).casefold().replace('’', "'").split())


def tokens(text):
    value = normalized(text)
    return {name for name, pattern in ALIASES.items() if re.search(pattern, value)}


def topic_for(area, text):
    value = normalized(text)
    if area in ('billing', 'privacy') or re.search(SENSITIVE, value):
        return 'incident'
    instructions = re.sub(r'\bi (?:reload and )?open my calendar\b', 'calendar', value) if area == 'calendar' else value
    if RESTRICTED.search(instructions) or unrelated_clause(area, value):
        return 'restricted'
    if re.search(r'\b(?:not|never|didn.t|doesn.t|wasn.t|isn.t)\b|没有回来|没再', value):
        return 'unclear'
    keys = tokens(value)
    if area == 'notifications':
        if re.search(r'crash|froze|freez|unresponsive|blank|badge|counter|dialog|popup|闪退|卡死|角标', value):
            return 'unclear'
        if re.search(r'clear(?:ed|ing)? (?:all|every|the whole)|cleared the list|section|stack|mark(?:ed)? (?:as )?read|全部', value):
            return 'unclear'
        if KEYS['swipe'] <= keys:
            if (not re.search(r'panel|tray|drawer|bell|notification|alert|通知|铃铛|面板', value)
                    or re.search(r'×|\bx\b|cross|pressed|tapped|deleted|removed|cleared|left|左', value)
                    or re.search(r'nothing|stays? open|still open|remains? open|no effect|没反应', value)):
                return 'unclear'
            return 'swipe'
        if (KEYS['restore'] <= keys and 'swipe' not in keys
                and re.search(r'\bnotification\b|\balert\b|bell item|单条通知', value)
                and not re.search(r'notifications\b|alerts\b|return(?:ed)? to|page came back', value)):
            return 'restore'
    elif area == 'sign_in' and KEYS['linkedin'] <= keys and re.search(r'cancel|取消', value):
        return 'linkedin'
    elif area == 'cv' and KEYS['review'] <= keys:
        return 'review'
    elif area == 'calendar' and KEYS['block'] <= keys:
        if not re.search(r'external|google|outlook|sync|availability|(?:different|next|another) week|空闲', value):
            return 'block'
    return 'unclear'


def reproducible(text):
    value = normalized(text)
    return all(re.search(part, value) for part in (
        r'sav\w*|add\w*|保存', r'(?<!\d)(?:(?:[01]?\d|2[0-3]):[0-5]\d(?!\d)|(?:0?[1-9]|1[0-2])\s?[ap]m\b)',
        r'reload|refresh|reopen|刷新', r'twice|every time|always|两次|每次',
    ))
