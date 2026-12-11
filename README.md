# ResQCloud — Cloud-Based Emergency Response & Resource Management System

A full-stack, serverless-ready emergency response platform connecting citizens in distress with emergency dispatchers and field rescue teams.

## Architecture & Tech Stack
- **Frontend (`/frontend`)**: React 19 (Vite) + Tailwind CSS v4 + React Router + `@react-google-maps/api` + Recharts + Lucide Icons.
- **Backend (`/backend`)**: Node.js + Express + `serverless-http` (AWS Lambda handler), Zod validation, JWT Auth (Cognito-ready), Helmet, CORS, and rate limiting.
- **Cloud Services (`/infra`)**: AWS SAM template (`infra/template.yaml`) provisioning API Gateway HTTP API, Lambda, DynamoDB (Incidents, Resources, Teams, Users), S3 evidence bucket (presigned URLs), and SNS emergency notification topic.
- **Mock Mode**: Runs end-to-end out of the box with zero API keys using seeded Bengaluru, India data (16 incidents, 11 fleet resources, 10 rescue teams, 13 hospitals/fire/police hubs) and an interactive Bengaluru tactical map fallback.

---

## Project Structure
```text
emergency-response-system/
├── backend/
│   ├── src/
│   │   ├── controllers/    # Auth, Incidents, Resources, Teams, Services/Analytics
│   │   ├── data/           # Realistic Bengaluru seed data
│   │   ├── middleware/     # JWT/Cognito auth & rate limiting
│   │   ├── routes/         # Express REST endpoints
│   │   ├── scripts/        # DynamoDB table seeder
│   │   ├── services/       # DynamoDB/Mock repository, S3 presigner, SNS publisher
│   │   ├── utils/          # Haversine distance, priority score, state machine, Zod schemas
│   │   ├── app.js          # Express app definition
│   │   ├── server.js       # Local HTTP server entry
│   │   └── lambda.js       # AWS Lambda serverless-http handler
│   ├── tests/api.test.js   # Unit & REST integration tests
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── components/     # Layout, ProtectedRoute, Dual-Mode EmergencyMap
│   │   ├── context/        # AuthContext
│   │   ├── pages/          # Landing, Report, Nearby, Track, Login, Dashboard, Resources, Team
│   │   ├── services/       # API client & presigned file uploader
│   │   └── utils/          # Constants & theme helpers
│   └── .env.example
└── infra/
    └── template.yaml       # AWS SAM deployment template
```

---

## Local Setup & Run Instructions

### 1. Configure Environment Variables
Copy the `.env.example` files to `.env` before running locally:
- `backend/.env`: copy `backend/.env.example`, keep `USE_MOCK_MODE=true` for local in-memory mode (or `false` with AWS credentials), and **set a private `JWT_SECRET`** (required in all environments; must be at least 32 characters in production). You can generate one locally with:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
  Never commit `backend/.env` or real secrets to version control.
- `frontend/.env`: copy `frontend/.env.example` (optionally add `VITE_GOOGLE_MAPS_API_KEY` for live Google Maps + Directions API).

#### Backend Variables (`backend/.env.example`)
| Variable | Description |
| --- | --- |
| `PORT` | Express port (default `5000`) |
| `CORS_ORIGIN` | Allowed frontend origin (default `http://localhost:5173`) |
| `USE_MOCK_MODE` | `true` for in-memory Bengaluru seed data; `false` for AWS DynamoDB/S3/SNS |
| `JWT_SECRET` | **Required** private secret key for signing JWT tokens (`>= 32` chars in production; no fallback) |
| `AWS_REGION` | AWS region (default `ap-south-1`) |
| `DYNAMODB_INCIDENTS_TABLE` | DynamoDB Incidents table name |
| `DYNAMODB_RESOURCES_TABLE` | DynamoDB Resources table name |
| `DYNAMODB_TEAMS_TABLE` | DynamoDB Teams table name |
| `DYNAMODB_USERS_TABLE` | DynamoDB Users table name |
| `S3_BUCKET` | S3 bucket for evidence photo uploads |
| `SNS_TOPIC_ARN` | SNS topic ARN for dispatch alerts |

#### Frontend Variables (`frontend/.env.example`)
| Variable | Description |
| --- | --- |
| `VITE_API_BASE_URL` | Backend API base URL (default `http://localhost:5000/api`) |
| `VITE_GOOGLE_MAPS_API_KEY` | Google Maps JS + Places + Directions API key (optional; uses mock map when empty) |

### 2. Install & Run Backend
```bash
cd backend
npm install
npm test      # Runs unit + end-to-end REST tests
npm run dev   # Starts API at http://localhost:5000
```

### 3. Install & Run Frontend
```bash
cd frontend
npm install
npm run dev   # Starts Vite app at http://localhost:5173
```

---

## Demo Credentials
| Role | Email | Password |
| --- | --- | --- |
| **Dispatcher** | `dispatcher@resqcloud.in` | `Dispatch@123` |
| **Admin** | `admin@resqcloud.in` | `Admin@123` |
| **Field Team (ALPHA-1)** | `team@resqcloud.in` | `Team@123` |

---

## Core Algorithms & API Endpoints
- **Nearest-Resource Matching**: Haversine great-circle distance ranking teams matching the incident capability (`medical` → ambulance, `fire` → fire truck, `flood` → rescue boat, `accident` → ambulance or police unit).
- **Priority Scoring (0–100)**: Combines severity weight + incident type weight + elapsed wait-time escalation.
- **State Machine**: Enforces `reported → assigned → en_route → arrived → resolved`.
- **Key Endpoints**:
  - `POST /api/incidents` (rate-limited citizen emergency submission)
  - `GET /api/incidents/:id` (accepts `INC-*` or citizen `EMG-2026-*` tracking ID)
  - `POST /api/incidents/:id/assign` (dispatcher assigns nearest team & triggers SNS)
  - `PATCH /api/incidents/:id/status` (team/dispatcher state transitions)
  - `GET /api/services/nearby` (closest hospitals, fire stations, police stations)
  - `GET/POST/PATCH/DELETE /api/resources` (fleet CRUD)
  - `POST /api/uploads/presign` (S3 presigned upload URL)

---

## AWS Serverless Deployment (SAM)
1. Ensure AWS CLI and AWS SAM CLI are installed and configured.
2. Deploy the stack from `/infra` (you must explicitly supply a secure `JwtSecret` of at least 32 characters—there is no default):
   ```bash
   cd infra
   sam build
   sam deploy --guided --parameter-overrides JwtSecret="<your-private-32+-char-secret>"
   ```
3. Seed the DynamoDB tables with initial Bengaluru data:
   ```bash
   cd ../backend
   # Set DYNAMODB_*_TABLE env vars to your deployed stack table names
   node src/scripts/seedDynamo.js
   ```
4. Build the frontend with `VITE_API_BASE_URL` pointing to the deployed `ApiUrl` output and host on S3 + CloudFront or AWS Amplify.

---

## GitHub Pages (Frontend) + Render (Backend) Deployment

This repository includes `.github/workflows/deploy-pages.yml` and `render.yaml` for automated deployment from GitHub:

1. **Deploy Backend on Render**:
   - Sign in to [Render](https://dashboard.render.com/), click **New → Blueprint**, and select `harishvj18/cloudproject`.
   - Render detects `render.yaml`, deploys `resqcloud-api` in Mock Mode, and gives you a live URL such as `https://resqcloud-api.onrender.com`.
2. **Configure GitHub Pages & API URL**:
   - In GitHub repository **Settings → Pages**, set **Source** to **GitHub Actions**.
   - In **Settings → Secrets and variables → Actions → Variables**, add `VITE_API_BASE_URL` = `https://<your-render-service>.onrender.com/api`.
   - *(Optional)* Add `VITE_GOOGLE_MAPS_API_KEY` under **Actions → Secrets**.
3. **Trigger Deploy**:
   - Every push to `main` (or **Actions → Deploy Frontend to GitHub Pages → Run workflow**) builds and publishes the frontend to `https://harishvj18.github.io/cloudproject/`.
