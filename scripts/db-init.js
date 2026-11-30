// Cria as tabelas no Postgres. Rode uma vez: npm run db:init
const fs = require('fs');
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
pool.query(fs.readFileSync(__dirname + '/../db/schema.sql', 'utf8'))
  .then(() => { console.log('Banco inicializado.'); process.exit(0); })
  .catch(e => { console.error(e); process.exit(1); });
