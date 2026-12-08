// nhost project settings. Override with VITE_* variables in frontend/.env
// (see .env.example); the defaults point at the deployed demo project.
export const NHOST_SUBDOMAIN =
  import.meta.env.VITE_NHOST_SUBDOMAIN || 'ppouljnhjstsyglhjsyl';
export const NHOST_REGION = import.meta.env.VITE_NHOST_REGION || 'ap-south-1';

export const GRAPHQL_HTTP_URL = `https://${NHOST_SUBDOMAIN}.hasura.${NHOST_REGION}.nhost.run/v1/graphql`;
export const GRAPHQL_WS_URL = `wss://${NHOST_SUBDOMAIN}.hasura.${NHOST_REGION}.nhost.run/v1/graphql`;
