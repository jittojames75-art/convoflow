import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { networkInterfaces } from "node:os";

const isPrivateIPv4 = (address: string) => {
  const [first, second] = address.split(".").map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
};
const lanHosts = Object.values(networkInterfaces()).flatMap((addresses) =>
  (addresses ?? [])
    .filter(({ address, family, internal }) => !internal && family === "IPv4" && isPrivateIPv4(address))
    .map(({ address }) => address)
);

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5174,
    strictPort: true,
    allowedHosts: lanHosts,
    proxy: {
      "/api": "http://127.0.0.1:4000"
    }
  }
});
