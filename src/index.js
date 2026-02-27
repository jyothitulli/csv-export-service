const express = require('express');
const { Pool } = require('pg');
const dotenv = require('dotenv');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib'); // Added for gzip compression

dotenv.config();

const app = express();
const PORT = process.env.API_PORT || 8080;
const EXPORT_STORAGE_PATH = process.env.EXPORT_STORAGE_PATH || '/app/exports';

// Ensure export directory exists
try {
    if (!fs.existsSync(EXPORT_STORAGE_PATH)) {
        fs.mkdirSync(EXPORT_STORAGE_PATH, { recursive: true });
        console.log(`📁 Created export directory: ${EXPORT_STORAGE_PATH}`);
    }
} catch (error) {
    console.error('❌ Failed to create export directory:', error);
    process.exit(1);
}

// Database connection pool
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
    console.error('Unexpected database pool error:', err);
});

// In-memory store for export jobs
const exportJobs = new Map();

// Middleware
app.use(express.json());

// Request logger - FIXED: removed extra 'res' parameter
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
    next();
});

// ==================== Health Check ====================
app.get('/health', (req, res) => {
    res.status(200).json({ 
        status: 'ok', 
        timestamp: new Date().toISOString(),
        exportsInProgress: Array.from(exportJobs.values()).filter(job => job.status === 'processing').length
    });
});

// ==================== Initiate Export ====================
app.post('/exports/csv', async (req, res) => {
    try {
        const exportId = uuidv4();
        
        const { 
            country_code, 
            subscription_tier, 
            min_ltv, 
            max_ltv,
            columns = '*',
            delimiter = ',',
            quoteChar = '"'
        } = req.query;
        
        console.log(`📝 New export request: ${exportId}`, { country_code, subscription_tier, min_ltv, max_ltv });
        
        // Parse columns
        const selectedColumns = columns === '*' 
            ? ['id', 'name', 'email', 'signup_date', 'country_code', 'subscription_tier', 'lifetime_value'] 
            : columns.split(',').map(col => col.trim());
        
        // Build WHERE clause
        const filters = [];
        const filterValues = [];
        let paramIndex = 1;
        
        if (country_code) {
            filters.push(`country_code = $${paramIndex++}`);
            filterValues.push(country_code);
        }
        if (subscription_tier) {
            filters.push(`subscription_tier = $${paramIndex++}`);
            filterValues.push(subscription_tier);
        }
        if (min_ltv) {
            filters.push(`lifetime_value >= $${paramIndex++}`);
            filterValues.push(parseFloat(min_ltv));
        }
        if (max_ltv) {
            filters.push(`lifetime_value <= $${paramIndex++}`);
            filterValues.push(parseFloat(max_ltv));
        }
        
        const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
        
        // Get total count
        const countQuery = `SELECT COUNT(*) FROM users ${whereClause}`;
        const countResult = await pool.query(countQuery, filterValues);
        const totalRows = parseInt(countResult.rows[0].count);
        
        console.log(`📊 Export ${exportId}: ${totalRows} rows`);
        
        // Create job record
        const job = {
            id: exportId,
            status: 'pending',
            progress: {
                totalRows,
                processedRows: 0,
                percentage: 0
            },
            filters: { country_code, subscription_tier, min_ltv, max_ltv },
            columns: selectedColumns,
            options: { delimiter, quoteChar },
            createdAt: new Date().toISOString(),
            completedAt: null,
            error: null,
            filePath: path.join(EXPORT_STORAGE_PATH, `export_${exportId}.csv`),
            canceled: false
        };
        
        exportJobs.set(exportId, job);
        
        // Start export job asynchronously
        setImmediate(() => {
            processExportJob(exportId, whereClause, filterValues, selectedColumns, delimiter, quoteChar)
                .catch(error => {
                    console.error(`❌ Export ${exportId} failed:`, error);
                    const job = exportJobs.get(exportId);
                    if (job) {
                        job.status = 'failed';
                        job.error = error.message;
                        job.completedAt = new Date().toISOString();
                    }
                });
        });
        
        res.status(202).json({
            exportId,
            status: 'pending',
            message: 'Export job initiated',
            totalRows
        });
        
    } catch (error) {
        console.error('Error initiating export:', error);
        res.status(500).json({ error: 'Failed to initiate export' });
    }
});

// ==================== Check Status ====================
app.get('/exports/:exportId/status', (req, res) => {
    const { exportId } = req.params;
    const job = exportJobs.get(exportId);
    
    if (!job) {
        return res.status(404).json({ error: 'Export job not found' });
    }
    
    res.status(200).json({
        exportId: job.id,
        status: job.status,
        progress: job.progress,
        error: job.error || null,
        createdAt: job.createdAt,
        completedAt: job.completedAt
    });
});

// ==================== Download Export ====================
app.get('/exports/:exportId/download', (req, res) => {
    const { exportId } = req.params;
    const job = exportJobs.get(exportId);
    
    console.log('='.repeat(50));
    console.log(`🔍 DOWNLOAD ENDPOINT HIT at ${new Date().toISOString()}`);
    console.log(`🔍 Export ID: ${exportId}`);
    console.log(`🔍 Headers:`, JSON.stringify(req.headers, null, 2));
    
    if (!job) {
        console.log(`❌ Job not found: ${exportId}`);
        return res.status(404).json({ error: 'Export job not found' });
    }
    
    if (job.status !== 'completed') {
        console.log(`❌ Job not completed: ${job.status}`);
        return res.status(425).json({ error: 'Export not ready', status: job.status });
    }
    
    try {
        const filePath = job.filePath;
        console.log(`🔍 File path: ${filePath}`);
        
        if (!fs.existsSync(filePath)) {
            console.log(`❌ File not found: ${filePath}`);
            return res.status(404).json({ error: 'Export file not found' });
        }
        
        const stat = fs.statSync(filePath);
        const fileSize = stat.size;
        const range = req.headers.range;
        
        // Check if client accepts gzip
        const acceptEncoding = req.headers['accept-encoding'] || '';
        const acceptsGzip = acceptEncoding.includes('gzip');
        
        console.log(`📊 File stats:`);
        console.log(`   - Size: ${fileSize} bytes`);
        console.log(`   - Accept-Encoding: "${acceptEncoding}"`);
        console.log(`   - Accepts Gzip: ${acceptsGzip}`);
        console.log(`   - Range: ${range || 'none'}`);
        
        // Set common headers
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="export_${exportId}.csv"`);
        res.setHeader('Accept-Ranges', 'bytes');
        
        if (range) {
            // Handle range request
            console.log(`📋 Processing RANGE request`);
            const parts = range.replace(/bytes=/, "").split("-");
            const start = parseInt(parts[0], 10);
            const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
            const chunksize = (end - start) + 1;
            
            console.log(`   Range: ${start}-${end}/${fileSize}`);
            
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
            res.setHeader('Content-Length', chunksize);
            
            const stream = fs.createReadStream(filePath, { start, end });
            stream.pipe(res);
        } 
        else if (acceptsGzip) {
            console.log(`🗜️ Using GZIP compression...`);
            
            // Set gzip header
            res.setHeader('Content-Encoding', 'gzip');
            // Don't set Content-Length when using gzip
            
            // Create streams
            const readStream = fs.createReadStream(filePath);
            const gzipStream = zlib.createGzip({ level: 6 });
            
            // Track compression
            let originalSize = 0;
            let compressedSize = 0;
            
            readStream.on('data', (chunk) => {
                originalSize += chunk.length;
            });
            
            gzipStream.on('data', (chunk) => {
                compressedSize += chunk.length;
            });
            
            gzipStream.on('end', () => {
                const ratio = ((compressedSize / originalSize) * 100).toFixed(1);
                console.log(`   ✅ Gzip complete: ${originalSize} -> ${compressedSize} bytes (${ratio}%)`);
            });
            
            // Pipe through gzip
            readStream.pipe(gzipStream).pipe(res);
            
            // Error handling
            readStream.on('error', (err) => {
                console.error('Read stream error:', err);
            });
            
            gzipStream.on('error', (err) => {
                console.error('Gzip stream error:', err);
            });
        } 
        else {
            console.log(`📄 Regular download (no compression)`);
            res.setHeader('Content-Length', fileSize);
            const stream = fs.createReadStream(filePath);
            stream.pipe(res);
        }
        
        console.log('='.repeat(50));
        
    } catch (error) {
        console.error('Download error:', error);
        res.status(500).json({ error: 'Failed to download export' });
    }
});

// ==================== Cancel Export ====================
app.delete('/exports/:exportId', (req, res) => {
    const { exportId } = req.params;
    const job = exportJobs.get(exportId);
    
    if (!job) {
        return res.status(404).json({ error: 'Export job not found' });
    }
    
    console.log(`🛑 Canceling export: ${exportId}`);
    
    job.canceled = true;
    job.status = 'canceled';
    job.completedAt = new Date().toISOString();
    
    // Clean up file
    try {
        if (job.filePath && fs.existsSync(job.filePath)) {
            fs.unlinkSync(job.filePath);
        }
    } catch (error) {
        console.error('Error deleting file:', error);
    }
    
    res.status(204).send();
});

// ==================== Export Job Processor ====================
async function processExportJob(exportId, whereClause, filterValues, columns, delimiter, quoteChar) {
    const job = exportJobs.get(exportId);
    if (!job || job.canceled) return;
    
    job.status = 'processing';
    console.log(`🔄 Processing export ${exportId} - Total rows: ${job.progress.totalRows}`);
    
    const client = await pool.connect();
    const fileStream = fs.createWriteStream(job.filePath);
    
    try {
        // Write CSV header
        fileStream.write(columns.join(delimiter) + '\n');
        
        // Use cursor for streaming
        await client.query('BEGIN');
        await client.query(`DECLARE export_cursor CURSOR FOR SELECT ${columns.join(', ')} FROM users ${whereClause}`, filterValues);
        
        let processed = 0;
        const batchSize = 1000;
        let lastLogTime = Date.now();
        
        while (!job.canceled) {
            const result = await client.query(`FETCH ${batchSize} FROM export_cursor`);
            
            if (result.rows.length === 0) break;
            
            for (const row of result.rows) {
                const csvRow = Object.values(row)
                    .map(value => value === null || value === undefined ? '' : String(value))
                    .join(delimiter) + '\n';
                fileStream.write(csvRow);
            }
            
            processed += result.rows.length;
            job.progress.processedRows = processed;
            job.progress.percentage = Math.round((processed / job.progress.totalRows) * 100);
            
            // Log progress every 5 seconds
            const now = Date.now();
            if (now - lastLogTime > 5000) {
                console.log(`📊 Export ${exportId} progress: ${job.progress.percentage}% (${processed}/${job.progress.totalRows})`);
                lastLogTime = now;
            }
        }
        
        await client.query('CLOSE export_cursor');
        await client.query('COMMIT');
        
        fileStream.end();
        
        await new Promise((resolve) => {
            fileStream.on('finish', resolve);
        });
        
        if (!job.canceled) {
            job.status = 'completed';
            job.progress.percentage = 100;
            job.completedAt = new Date().toISOString();
            console.log(`✅ Export ${exportId} completed: ${processed} rows`);
        }
        
    } catch (error) {
        await client.query('ROLLBACK');
        fileStream.end();
        if (fs.existsSync(job.filePath)) {
            fs.unlinkSync(job.filePath);
        }
        throw error;
    } finally {
        client.release();
    }
}

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('Shutting down gracefully...');
    pool.end(() => {
        console.log('Database pool closed');
        process.exit(0);
    });
});

// Start server
async function startServer() {
    try {
        const client = await pool.connect();
        await client.query('SELECT NOW()');
        client.release();
        console.log('✅ Database connected successfully');
        
        app.listen(PORT, () => {
            console.log(`🚀 Server running on port ${PORT}`);
            console.log(`📁 Export storage: ${EXPORT_STORAGE_PATH}`);
            console.log(`💾 Database: ${process.env.DB_NAME}@${process.env.DB_HOST}`);
        });
    } catch (error) {
        console.error('❌ Database connection failed:', error.message);
        console.log('Retrying in 5 seconds...');
        setTimeout(startServer, 5000);
    }
}

startServer();