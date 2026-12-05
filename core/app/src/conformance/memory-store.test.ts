import { InMemoryStore, storeSuite } from "@fleetwright/app/conformance";

storeSuite(() => new InMemoryStore());
