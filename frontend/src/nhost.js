import { NhostClient } from '@nhost/nhost-js';
import { NHOST_SUBDOMAIN, NHOST_REGION } from './config';

export const nhost = new NhostClient({
  subdomain: NHOST_SUBDOMAIN,
  region: NHOST_REGION,
});
