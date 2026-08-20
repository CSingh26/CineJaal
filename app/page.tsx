import { CineJaal } from "@/components/CineJaal";
import { loadMetadata } from "@/lib/cinejaal/dataset";

/**
 * The shell renders on the server with metadata only (3 KB); the graph and
 * entity files are fetched by the client after first paint so the masthead,
 * type and era ground are on screen immediately.
 */
export default async function Page() {
  const metadata = await loadMetadata();
  return <CineJaal metadata={metadata} />;
}
