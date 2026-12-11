// Startup file for cPanel "Setup Node.js App" (Phusion Passenger).
// Loads .env, then starts React Router's production server on the port Passenger gives it.
const fs = require("node:fs");
const path = require("node:path");

const envFile = path.join(__dirname, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
process.env.NODE_ENV = process.env.NODE_ENV || "production";

process.argv = [process.argv[0], "react-router-serve", path.join(__dirname, "build/server/index.js")];
require(path.join(__dirname, "node_modules/@react-router/serve/bin.js"));
