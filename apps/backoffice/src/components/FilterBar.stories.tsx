import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { defaultUrlListFilters, toUrlQueryString, type UrlListFilters } from "../lib/url-filters";
import { FilterBar } from "./FilterBar";

const meta = {
  id: "apollo-filters",
  title: "Patrones/Filtros en URL",
  component: FilterBar,
  args: {
    values: defaultUrlListFilters,
    onChange: () => {},
  },
} satisfies Meta<typeof FilterBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Interactive: Story = {
  render: function UrlFiltersExample() {
    const [filters, setFilters] = useState<UrlListFilters>({
      q: "",
      status: "all",
      page: 1,
    });
    const queryPreview = toUrlQueryString(filters) || "(sin parámetros)";
    return (
      <div className="story-stack">
        <FilterBar values={filters} onChange={setFilters} />
        <p className="help">
          Consulta sincronizada en URL: <code className="code">{queryPreview}</code>
        </p>
      </div>
    );
  },
};

export const WithActiveFilters: Story = {
  render: function ActiveFiltersExample() {
    const [filters, setFilters] = useState<UrlListFilters>({
      q: "PUJ",
      status: "active",
      page: 1,
    });
    return (
      <div className="story-stack">
        <FilterBar values={filters} onChange={setFilters} />
        <p className="help">
          Consulta sincronizada en URL:{" "}
          <code className="code">{toUrlQueryString(filters) || "(sin parámetros)"}</code>
        </p>
      </div>
    );
  },
};
