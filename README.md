# Unvague

## Live website

- **Frontend:** [https://unvague-frontend.vercel.app/](https://unvague-frontend.vercel.app/)
- **Backend API:** [https://unvague-backend.vercel.app/api/health](https://unvague-backend.vercel.app/api/health)

The backend and frontend are maintained in separate folders.

- [Backend](backend/README.md)
- [Frontend](frontend/README.md)

## Local setup

Run `npm ci` and `npm start` in `backend`. The server serves the sibling frontend. Open http://127.0.0.1:5000/.

For checks, run `npm test` in the backend and `npm ci`, `npm run check`, `npm run build`, and `npm test` in the frontend.

