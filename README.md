# Denver Weather Market Co-Pilot

Advisory system for KDEN (Denver International Airport) daily temperature markets. Combines 20 years of historical climate data with live METAR observations, a deterministic probability model, and OpenAI interpretation layer.

**Note:** This is an analysis tool only. No trading execution is performed.

## Features

- **Historical Climate Data**: 20 years of NOAA GHCND daily high/low temperatures
- **Live METAR Ingestion**: Real-time weather observations from Aviation Weather Center
- **Deterministic Probability Model**: Time-of-day aware similar-day analysis
- **AI Interpretation**: OpenAI-powered analysis with Denver-specific weather knowledge
- **Full Audit Trail**: Every model run is stored for performance analysis

## Prerequisites

- Node.js 20+
- PostgreSQL 15+
- NOAA CDO API token ([Get one here](https://www.ncdc.noaa.gov/cdo-web/token))
- OpenAI API key

## Setup

### 1. Clone and Install

```bash
git clone <repository-url>
cd denver-copilot
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your credentials:

```env
DATABASE_URL=postgres://user:pass@localhost:5432/denver_copilot
NOAA_TOKEN=your_noaa_token
OPENAI_API_KEY=your_openai_key
INTERNAL_JOB_TOKEN=your_secure_random_token
```

### 3. Create Database

```bash
createdb denver_copilot
```

### 4. Run Migrations

```bash
npm run migrate:up
```

### 5. Seed Station Data

```bash
npm run seed
```

### 6. Backfill Historical Data

This fetches 20 years of daily climate data from NOAA. Takes approximately 10-15 minutes due to API rate limits.

```bash
npm run backfill
```

Or specify a different number of years:

```bash
node scripts/backfill_noaa_daily.js --years 10
```

## Running the Server

### Development Mode (with local cron jobs)

```bash
npm run dev
```

This starts the server with automatic METAR polling every 5 minutes.

### Production Mode (without local cron)

```bash
npm start
```

In production, trigger jobs via the internal API endpoints or external scheduler.

## API Endpoints

### Public Endpoints

#### Get Today's Features
```bash
curl http://localhost:3000/api/kden/today
```

Returns current daily features and last 3 METAR observations.

#### Get Recent METARs
```bash
curl http://localhost:3000/api/kden/metar?hours=6
```

Returns all METAR observations for the last N hours (max 24).

#### Get Climate Statistics
```bash
curl http://localhost:3000/api/kden/climate?month=3
```

Returns mean/median/p10/p90 for high and low temperatures for a given month.

#### Get Past Model Runs
```bash
curl http://localhost:3000/api/kden/model-runs?limit=5
```

Returns the last N model runs with probabilities and LLM analysis.

#### Run Full Analysis
```bash
curl -X POST http://localhost:3000/api/kden/run
```

Runs the complete analysis pipeline:
1. Loads current daily features
2. Runs deterministic similar-day model
3. Generates OpenAI interpretation
4. Stores results for audit

### Internal Endpoints

All internal endpoints require authentication:

```bash
curl -X POST http://localhost:3000/internal/jobs/poll-metar \
  -H "Authorization: Bearer $INTERNAL_JOB_TOKEN"
```

Available internal jobs:
- `POST /internal/jobs/poll-metar` - Fetch latest METAR data
- `POST /internal/jobs/update-features` - Update daily features
- `POST /internal/jobs/capture-cli` - Capture NWS CLI settlement data
- `POST /internal/jobs/run-analysis` - Run full analysis

## How the Model Works

### Deterministic Similar-Day Analysis

The model finds historically similar days based on:

1. **Seasonal Window**: Days within ±15 calendar days of today
2. **Time-of-Day Filtering**:
   - **Early Morning (before 10 AM)**: Wide distribution, minimal filtering
   - **Midday (10 AM - 2 PM)**: Filter to `[max_so_far - 2, max_so_far + 12]`
   - **Afternoon (2 PM - 5 PM)**: Filter to `[max_so_far - 1, max_so_far + 6]`
   - **Late Day (after 5 PM)**: Filter to `[max_so_far - 1, max_so_far + 2]`
3. **Trend Adjustment**: Tightens range if temperature is falling

### LLM Layer

The OpenAI layer:
- Interprets the deterministic distribution
- Provides Denver-specific context (Chinooks, upslope, fronts)
- Identifies risk factors and triggers
- **Never invents probabilities** - only uses provided data

## Package Scripts

```json
{
  "start": "node src/server.js",
  "dev": "RUN_JOBS_LOCALLY=true node src/server.js",
  "migrate:up": "node-pg-migrate up",
  "migrate:down": "node-pg-migrate down",
  "seed": "node scripts/seed_station.js",
  "backfill": "node scripts/backfill_noaa_daily.js --years 20",
  "test": "node --test test/*.test.js"
}
```

## Running Tests

```bash
npm test
```

## Database Schema

### Tables

- **stations**: Airport station configuration
- **daily_climate**: Historical and NWS CLI temperature data
- **metar_observations**: Parsed METAR weather observations
- **daily_features**: Live snapshot of today's conditions (updated every 5 min)
- **model_runs**: Audit log of all analyses

## Architecture Decisions

1. **LLM never computes probabilities**: The model is deterministic. LLM interprets only.
2. **Every analysis is audited**: `model_runs` stores inputs, outputs, and LLM response.
3. **Denver-only in code, multi-city in schema**: `stations` table supports future expansion.
4. **NWS CLI is settlement truth**: When both sources exist, CLI is authoritative.
5. **Time-of-day awareness**: The model behaves differently at 9 AM vs 3 PM.
6. **Fail gracefully**: External service failures don't block the system.

## Data Sources

- **Historical Climate**: NOAA NCEI Climate Data Online (GHCND dataset)
- **Live Weather**: Aviation Weather Center METAR API
- **Settlement Data**: NWS CLI product (Climate Report for DEN)

## License

ISC
