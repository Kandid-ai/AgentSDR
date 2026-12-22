# Data integrations

An organization has one Treg connection. The platform credential store encrypts the team key. Only an owner or admin can change it. The public demo blocks data requests.

- `catalog.ts` lists the supported Tables actions. Each entry defines a Treg endpoint, request format, estimated USD price and JSON pointers for the output columns.
- `treg/client.ts` handles authenticated server requests, error translation, balance checks and receipt costs. Use a fixed endpoint or a catalog key. Never forward a client-supplied URL, request body or header.
- `treg/actions.ts` maps validated grid inputs and records results for the existing Tables worker. New enrichments default to manual runs.
- `../prospecting/` maps the allowed Prospeo search filters and returns a limited set of fields. Opening a saved search only loads its filters. Search and contact reveals are distinct requests.

For a new provider action, check its shared-key eligibility, method, price and response shape in the [Treg catalog](https://treg.to/tools). Add a mapping and offline test. Do not add an account form, a direct provider SDK or a fallback to a second service.

## Prospecting filters

The sidebar and the server share the fields in `src/lib/prospecting/filters.ts`. Check [Treg people](https://treg.to/catalog/endpoints/prospeo.people.search), [companies](https://treg.to/catalog/endpoints/prospeo.companies.search) and [suggestions](https://treg.to/catalog/endpoints/prospeo.search.suggestions) against the [Prospeo filter reference](https://prospeo.io/api-docs/filters-documentation) when updating them. The two search operations accept native filter objects. People supports the company filters plus person criteria, current employer IDs and person seeds for lookalikes.

`searchFilters.ts` validates and nests only the listed paths. A keyword search uses every source unless specific sources are selected. AgentSDR lead and campaign exclusions run locally. Saved searches store the criteria, and reading an older single-value search upgrades it in memory. Dashboard lists, personas and duplicate settings have no public API equivalent. The upstream plan may limit individual filters. Never retry a restricted search with criteria removed.

## Upgrading an existing installation

Stop the old app and grid workers. Back up the database and check which data will be retired before running `scripts/migrate-data-to-treg.sql` with psql and `ON_ERROR_STOP=1`. It deletes the old storefront tables, qualification campaigns and direct enrichment credentials. It cancels their jobs and keeps existing workbook values as static columns. Recreate any enrichment actions you want to run through Treg.

Fresh installations use `db/schema.sql`. Run `bun run db:check` after setup or migration. The automated provider tests use synthetic responses and require no Treg key.
