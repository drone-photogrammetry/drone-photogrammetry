"use strict";

// Display metadata for the top-level content sections.
// `slug` matches the directory name under content/; `icon` is inline SVG markup.
// `color` is the light-theme accent and `colorDark` its dark-theme partner —
// the light hues are too dark to read as text on the dark surface, so the
// templates emit both and the stylesheet picks whichever theme is active.
module.exports = [
  {
    slug: "core-photogrammetry-fundamentals-for-python-pipelines",
    url: "/core-photogrammetry-fundamentals-for-python-pipelines/",
    label: "Fundamentals",
    color: "#0e7490",
    colorDark: "#35bcd8",
    blurb:
      "Treat photogrammetry as deterministic software: schema-enforced ingestion, geometric validation, strict CRS handling, and unattended job orchestration across a fleet.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 8l10 5 10-5-10-5Z"/><path d="M2 13l10 5 10-5"/><path d="M2 18l10 5 10-5"/></svg>',
  },
  {
    slug: "automated-image-alignment-feature-matching-workflows",
    url: "/automated-image-alignment-feature-matching-workflows/",
    label: "Image Alignment",
    color: "#7c3aed",
    colorDark: "#bda4fb",
    blurb:
      "Feature detection, bundle adjustment, parallel and GPU-accelerated matching, and memory-safe point-cloud workflows that survive large UAV datasets.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="13" height="13" rx="2"/><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M12 8v8M8 12h8"/></svg>',
  },
  {
    slug: "ground-control-point-optimization-coordinate-sync",
    url: "/ground-control-point-optimization-coordinate-sync/",
    label: "GCP & Coordinates",
    color: "#15803d",
    colorDark: "#57d98a",
    blurb:
      "Auto-tag GCPs, geotag from RTK/PPK trajectories, distribute residual errors, transform coordinates with pyproj, and lock survey-grade accuracy thresholds.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></svg>',
  },
  {
    slug: "dem-dsm-generation-raster-export-automation",
    url: "/dem-dsm-generation-raster-export-automation/",
    label: "DEM & Export",
    color: "#b45309",
    colorDark: "#f0ad3c",
    blurb:
      "Rasterize dense point clouds into DSM and DTM surfaces with PDAL, export validated Cloud-Optimized GeoTIFFs with rasterio, derive contours and hillshade with GDAL, and serve the result as web tiles.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 20h20"/><path d="M4 16l4.5-6.5L12 14l3-4.5L20 16"/><path d="M2 20l6-3 4 2 4-2 6 3"/></svg>',
  },
];
