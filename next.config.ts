import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["shiki"],
  reactStrictMode: false,
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
