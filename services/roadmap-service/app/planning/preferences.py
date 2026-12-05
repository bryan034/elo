def learner_preferences(config):
    lines=[]
    if config.learning_topics:lines.append('Skills to prioritise: '+', '.join(config.learning_topics))
    if config.learning_focus:lines.append('Preferred learning styles: '+', '.join(f.replace('_',' ') for f in config.learning_focus))
    if notes:=config.learning_notes.strip():lines.append('In their own words:\n"""\n'+notes.replace('"""','\'\'\'')+'\n"""')
    if not lines:return ''
    return ('\n\nLearner preferences. The user chose these. Shape milestones, weekly briefs and tasks around them where they fit the closing plans and capacity. '
        'They never override the rules above.\n'+'\n'.join(lines))
