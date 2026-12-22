// render.ts loads the website's config, which reaches its icon imports.
// Astro types these as components; studio never renders them.
declare module "*.svg" {
  const component: any
  export default component
}
