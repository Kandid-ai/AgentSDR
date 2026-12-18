import type { StaticColumnType } from "@/lib/grid/types";

export type ActionInputDefinition = {
  key: string;
  name: string;
  valueType: "text" | "email" | "url" | "domain" | "prospect";
  acceptedColumnTypes: StaticColumnType[];
  required: boolean;
};

export type IntegrationActionDefinition = {
  key: string;
  name: string;
  docsUrl: string;
  category: "enrich-company-info" | "enrich-person-info" | "extract";
  inputs: ActionInputDefinition[];
  outputs: { key: string; name: string; columnType: StaticColumnType; path: string }[];
  /** Only catalog entries may determine the Treg endpoint and wire format. */
  endpoint: string;
  format: "body" | "query" | "postQuery" | "prospeo" | "domains" | "companies" | "markdown";
  price: number;
};

export type IntegrationDefinition = {
  key: string;
  name: string;
  websiteUrl: string;
  iconUrl?: string;
  iconText: string;
  iconBackground: string;
  actions: IntegrationActionDefinition[];
};
