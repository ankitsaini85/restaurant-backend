require('dotenv').config();
const { query, getPool } = require('./config/db');
(async () => {
  try {
    const result = await query(`
      SELECT DB_NAME() AS databaseName,
             @@SERVERNAME AS serverName,
             CAST(SERVERPROPERTY('ProductVersion') AS varchar(50)) AS sqlVersion
    `);
    console.log('SQL Server connection successful:');
    console.table(result.recordset);
    await (await getPool()).close();
    process.exit(0);
  } catch (error) {
    console.error('SQL Server connection failed:', error.message);
    process.exit(1);
  }
})();
