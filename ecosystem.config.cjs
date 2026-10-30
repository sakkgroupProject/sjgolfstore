module.exports = {
  apps: [
    {
      name: "sjgolf-store",
      script: "node_modules/next/dist/bin/next",
      args: "start",
      instances: "max", // Automatically balances across the 2 vCPUs
      exec_mode: "cluster",
      env: {
        PORT: 3000,
        NODE_ENV: "production",
      },
      max_memory_restart: "1G",
    },
  ],
};
