const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    namedPlaceholders: true
});

async function migrate() {
    try {
        const connection = await pool.getConnection();
        console.log('✅ Connected to database.');

        // 1. Users Table
        await connection.query(`
            CREATE TABLE IF NOT EXISTS users (
                steamId VARCHAR(50) PRIMARY KEY,
                displayName VARCHAR(100),
                avatar VARCHAR(255),
                role ENUM('admin', 'gamemaster', 'player') DEFAULT 'player',
                createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('✅ Users table created/verified.');

        // 2. Invites Table
        await connection.query(`
            CREATE TABLE IF NOT EXISTS invites (
                code VARCHAR(20) PRIMARY KEY,
                role ENUM('admin', 'gamemaster', 'player') DEFAULT 'player',
                createdBy VARCHAR(50),
                usedBy VARCHAR(50),
                isUsed BOOLEAN DEFAULT FALSE,
                createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('✅ Invites table created/verified.');

        // 3. Missions Table
        await connection.query(`
            CREATE TABLE IF NOT EXISTS missions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255),
                startTime DATETIME DEFAULT CURRENT_TIMESTAMP,
                endTime DATETIME,
                status ENUM('active', 'ended') DEFAULT 'active',
                createdBy VARCHAR(50)
            )
        `);
        console.log('✅ Missions table created/verified.');

        // 4. Update Events Table (Add missionId)
        try {
            await connection.query(`
                ALTER TABLE events ADD COLUMN missionId INT
            `);
            console.log('✅ Added missionId column to events table.');
        } catch (e) {
            if (e.code === 'ER_DUP_FIELDNAME') {
                console.log('ℹ️ missionId column already exists in events table.');
            } else {
                throw e;
            }
        }

        // 5. Add Foreign Key for missionId (optional but good practice)
        // Note: We skip strict FK constraint creation here to avoid issues if missions table is empty/recreated differently, 
        // but typically you'd add: ADD CONSTRAINT fk_mission FOREIGN KEY (missionId) REFERENCES missions(id)

        console.log('✅ Migration complete.');
        connection.release();
        process.exit(0);
    } catch (err) {
        console.error('❌ Migration failed:', err);
        process.exit(1);
    }
}

migrate();
