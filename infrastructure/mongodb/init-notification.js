const root = new Mongo('mongodb://elo_admin:' + encodeURIComponent(process.env.MONGO_ROOT_PASSWORD) + '@mongodb:27017/admin');
const password = process.env.NOTIFICATION_DB_PASSWORD;
if (!password) throw new Error('Set the Notification database password.');
const db = root.getDB('elo_notification');
if (!db.getUser('elo_notification')) db.createUser({user: 'elo_notification', pwd: password, roles: [{role: 'readWrite', db: 'elo_notification'}]});
try { new Mongo('mongodb://elo_notification:' + encodeURIComponent(password) + '@mongodb:27017/elo_notification').getDB('elo_notification').getCollection('notifications').findOne(); }
catch (_) { throw new Error('The Notification database password does not match its existing database user. Preserve the original value.'); }
print('Notification database access is ready.');
