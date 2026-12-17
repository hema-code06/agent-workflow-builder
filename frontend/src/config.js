export const NHOST_SUBDOMAIN =
  import.meta.env.VITE_NHOST_SUBDOMAIN || 'ppouljnhjstsyglhjsyl';
export const NHOST_REGION = import.meta.env.VITE_NHOST_REGION || 'ap-south-1';

export const GRAPHQL_HTTP_URL = `https://${NHOST_SUBDOMAIN}.hasura.${NHOST_REGION}.nhost.run/v1/graphql`;
export const GRAPHQL_WS_URL = `wss://${NHOST_SUBDOMAIN}.hasura.${NHOST_REGION}.nhost.run/v1/graphql`;

export const BACKEND_URL = (
  import.meta.env.VITE_BACKEND_URL || 'https://agent-workflow-builder.onrender.com'
).replace(/\/$/, '');
