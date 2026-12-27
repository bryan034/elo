const root = new Mongo('mongodb://elo_admin:' + encodeURIComponent(process.env.MONGO_ROOT_PASSWORD) + '@mongodb:27017/admin');
const password = process.env.PORTAL_DB_PASSWORD;
if (!password) throw new Error('Set the Admin portal database password.');
const db = root.getDB('elo_portal');
if (!db.getUser('elo_portal')) db.createUser({user: 'elo_portal', pwd: password, roles: [{role: 'readWrite', db: 'elo_portal'}]});
try { new Mongo('mongodb://elo_portal:' + encodeURIComponent(password) + '@mongodb:27017/elo_portal').getDB('elo_portal').getCollection('members').findOne(); }
catch (_) { throw new Error('The Admin portal database password does not match its existing database user. Preserve the original value.'); }
print('Admin portal database access is ready.');
