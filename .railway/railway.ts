import { defineRailway, project, service } from 'railway/iac';

export default defineRailway(() => {
  const api = service('api', {
    build: 'npm run build',
    start: 'npm start -- --hostname 0.0.0.0',
    healthcheck: '/api/health',
    healthcheckTimeout: 60,
    replicas: { 'us-east4-eqdc4a': 1 },
  });

  return project('analizador-cvs', { resources: [api] });
});
