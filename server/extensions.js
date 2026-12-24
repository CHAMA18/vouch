import { registerAuthRoutes } from './routes/auth.js';
import { registerAccountRoutes } from './routes/account.js';
import { registerVaultRoutes } from './routes/vault.js';
import { registerDealsRoutes } from './routes/deals.js';
import { registerChatRoutes } from './routes/chat.js';
import { registerE2eeRoutes } from './routes/e2ee.js';
import { registerIdentityRoutes } from './routes/identity.js';
import { registerSupportRoutes } from './routes/support.js';
import { registerSupportChatRoutes } from './routes/supportChat.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerProfileApprovalRoutes } from './routes/profileApproval.js';
import { registerFeaturesRoutes } from './routes/features.js';

export { enforceRateLimit } from './services/core.js';
export { performAcceptance, maybeRunMaintenance, runReminders, runRetentionCleanup } from './services/deals.js';

export function registerExtensionRoutes(app, deps) {
  registerAuthRoutes(app, deps);
  registerAccountRoutes(app, deps);
  registerVaultRoutes(app, deps);
  registerDealsRoutes(app, deps);
  registerE2eeRoutes(app, deps);
  registerChatRoutes(app, deps);
  registerIdentityRoutes(app, deps);
  registerSupportRoutes(app, deps);
  registerSupportChatRoutes(app, deps);
  registerAdminRoutes(app, deps);
  registerProfileApprovalRoutes(app, deps);
  registerFeaturesRoutes(app, deps);
}
