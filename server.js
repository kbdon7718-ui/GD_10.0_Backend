import "dotenv/config";

import { requireEnv } from "./config/requireEnv.js";
import { startKeepAlive } from "./utils/keepAlive.js";

// Validate configuration before importing the application (which initializes routes,
// database clients, and background synchronization) or accepting traffic.
requireEnv();

const { default: app, startBackgroundServices } = await import("./app.js");
const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  // eslint-disable-next-line no-console
  console.log(`🚀 Backend running on port ${PORT}`);
  // Optional background work starts only after configuration validation and listen.
  startBackgroundServices();
  // Free hosting sleeps after 15 idle minutes; ping ourselves so requests never wait for a cold start.
  startKeepAlive();
});
