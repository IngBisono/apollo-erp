import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  framework: {
    name: "@storybook/react-vite",
    options: { builder: { viteConfigPath: ".storybook/vite.config.ts" } },
  },
  stories: ["../src/components/**/*.stories.tsx", "../src/features/**/*.stories.tsx"],
  core: { disableTelemetry: true, enableCrashReports: false },
  typescript: { reactDocgen: false },
};

export default config;
