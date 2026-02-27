🎯 What's This All About?
Ever tried exporting a million records from a database and had your app crash? Yeah, me too. That's exactly why I built this. Instead of loading everything into memory (which kills your server), it streams data in small chunks, compresses it on the fly, and lets you track progress along the way.

Real-world use cases:
An e-commerce store exporting years of order history

A marketing platform pulling user data for analysis

Analytics tools generating reports from large datasets

🏗️ How It Works
The service is built with Node.js and PostgreSQL, all wrapped in Docker. Here's the flow:

You request an export (with filters, custom columns, etc.)

The API kicks off a background job and gives you an ID

You can check progress anytime using that ID

When it's done, download the CSV - with gzip compression if you want!

Changed your mind? Cancel anytime

✨ Features
Streaming architecture - handles millions of rows without memory issues

Background jobs - API stays snappy while exports run

Progress tracking - see exactly how many rows are done

Gzip compression - files are ~64% smaller (tested!)

Resumable downloads - if your download interrupts, pick up where you left off

Customizable - pick specific columns, change delimiters, etc.

Concurrent exports - run multiple exports at once

Cancel anytime - stops processing and cleans up files

🛠️ Tech Stack
Node.js (v18) - the runtime

Express - API framework

PostgreSQL (v15) - where the data lives

Docker - containerization

zlib - built-in gzip compression

🚀 Quick Start
Prerequisites
Docker and Docker Compose installed

Git (optional)

1. Clone and Setup
bash
git clone <your-repo-url>
cd csv-export-service
2. Environment Variables
Copy the example env file:

bash
cp .env.example .env
Edit .env if needed (the defaults work fine).

3. Fire it up
bash
docker-compose up --build -d
This spins up:

PostgreSQL on port 5432

The app on port 8080

4. Check it's alive
bash
curl http://localhost:8080/health
You should see: {"status":"ok","timestamp":"..."}

5. Wait for the data (important!)
The database automatically seeds with 10 million users on first start. This takes about 5-15 minutes. You can watch progress:

bash
docker logs -f export-db
Wait until you see "10 million records inserted successfully!"

📝 API Endpoints
1. Start an Export
bash
curl -X POST "http://localhost:8080/exports/csv?country_code=US&columns=id,email,lifetime_value"
Options:

country_code - filter by country (US, GB, CA, etc.)

subscription_tier - free, basic, premium, enterprise

min_ltv / max_ltv - filter by lifetime value

columns - which fields to include (comma-separated)

delimiter - change from comma to something else (e.g., |)

Response: You get an exportId - save this!

2. Check Progress
bash
curl "http://localhost:8080/exports/your-export-id-here/status"
Shows status, percentage, row counts, timestamps.

3. Download the CSV
bash
# Regular download
curl -O -J "http://localhost:8080/exports/your-export-id-here/download"

# With gzip compression (much smaller!)
curl -H "Accept-Encoding: gzip" -O -J "http://localhost:8080/exports/your-export-id-here/download"

# Resumable download (get first 1000 bytes)
curl -H "Range: bytes=0-1000" -O -J "http://localhost:8080/exports/your-export-id-here/download"
4. Cancel an Export
bash
curl -X DELETE "http://localhost:8080/exports/your-export-id-here"
🧪 Testing It Out
Here's a quick test sequence:

bash
# 1. Start a small export (JP only has ~21 users)
EXPORT_ID=$(curl -s -X POST "http://localhost:8080/exports/csv?country_code=JP" | grep -o '"exportId":"[^"]*"' | cut -d'"' -f4)

# 2. Check status
curl "http://localhost:8080/exports/$EXPORT_ID/status"

# 3. When completed, download with compression
curl -H "Accept-Encoding: gzip" -v -o test.csv.gz "http://localhost:8080/exports/$EXPORT_ID/download"

# 4. Compare with uncompressed
curl -o test.csv "http://localhost:8080/exports/$EXPORT_ID/download"
ls -la test.csv test.csv.gz  # See the size difference!
📊 Performance
Tested with 3.5 million US users:

Export time: ~36 seconds

Memory usage: ~35MB (well under 150MB limit)

Compression: 184MB → 66MB (64% smaller)

Multiple concurrent exports? No problem - the health endpoint stays responsive throughout.