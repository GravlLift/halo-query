import type { TokenPersister } from 'halo-infinite-api';
import { nodeFsTokenPersister } from 'halo-infinite-api/token-persisters';

export const tokenPersister: TokenPersister = nodeFsTokenPersister;
