const profile = db.getSiblingDB('elo_profile');
const fs = require('fs');
const password = fs.readFileSync('/run/feedback/database', 'utf8').trim();

// The original demo had only a readWrite user, which cannot provision a narrower role.
// Read its stopped volume through an authenticated, loopback-only copy. Never modify the original.
if (fs.existsSync('/previous/WiredTiger')) {
  const run = (command, args) => require('child_process').execFileSync(command, args, {stdio: 'ignore', timeout: 60000});
  const copy = fs.mkdtempSync('/tmp/feedback-');
  const files = fs.readdirSync('/previous').filter(name => /^(WiredTiger.*|.+\.wt|storage\.bson|journal)$/.test(name));
  run('cp', ['--sparse=always', '-R', ...files.map(name => '/previous/' + name), copy]);
  run('mongod', ['--dbpath', copy, '--bind_ip', '127.0.0.1', '--auth', '--port', '27018',
                 '--logpath', '/tmp/previous.log', '--fork']);
  try {
    const previous = new Mongo('mongodb://127.0.0.1:27018/?directConnection=true').getDB('elo_profile');
    if (!previous.auth('feedback', password).ok) throw new Error('Cannot authenticate previous feedback demo');
    const tester = previous.accounts.findOne({provider: 'local_test', email: 'tester@feedback.example.test',
                                             email_verified: true, feedback_erasing: {$ne: true}});
    const sources = [{source: 'fixture'}];
    if (tester) {
      profile.accounts.insertOne(tester);
      sources.push({source: 'settings', owner: tester.id});
    }
    previous.product_feedback.find({$or: sources, state: {$nin: ['erasing', 'receiving']}})
      .forEach(row => profile.product_feedback.insertOne(row));
  } finally {
    run('mongod', ['--dbpath', copy, '--shutdown']);
    fs.rmSync(copy, {recursive: true});
  }
}

profile.createUser({
  user: 'feedback',
  pwd: password,
  roles: [{ role: 'readWrite', db: 'elo_profile' }],
});
profile.createRole({
  role: 'reviewReports',
  privileges: [{
    resource: { db: 'elo_profile', collection: 'product_feedback' },
    actions: ['find', 'insert', 'update', 'remove', 'createIndex'],
  }],
  roles: [],
});
profile.createUser({
  user: 'feedback_review',
  pwd: fs.readFileSync('/run/reviewer/database', 'utf8').trim(),
  roles: [{ role: 'reviewReports', db: 'elo_profile' }],
});
