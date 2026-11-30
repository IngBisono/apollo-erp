import type { Preview } from "@storybook/react-vite";
import { useLayoutEffect } from "react";
import "../src/theme/tokens.css";
import "../src/styles.css";

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Tema de Apollo",
      toolbar: {
        icon: "circlehollow",
        items: [
          { value: "light", title: "Claro" },
          { value: "dark", title: "Oscuro" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light" },
  decorators: [
    function ThemeCanvas(Story, context) {
      const theme = context.globals.theme === "dark" ? "dark" : "light";
      useLayoutEffect(() => {
        document.documentElement.lang = "es";
        document.documentElement.dataset.theme = theme;
      }, [theme]);
      return (
        <main>
          <Story />
        </main>
      );
    },
  ],
};

export default preview;
