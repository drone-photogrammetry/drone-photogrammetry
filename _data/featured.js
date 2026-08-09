"use strict";

// Curated homepage lists. The section cards and the full guide index are
// generated from the content tree; these two are editorial choices and are
// updated as part of each content phase.
module.exports = {
  // The failures readers arrive with. Kept short on purpose — the full
  // catalogue is listed further down the page.
  startHere: [
    "/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/resolving-odm-exit-code-1-and-137-oom/",
    "/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/fixing-odm-cannot-find-images-in-project-path/",
    "/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/",
    "/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-not-enough-inliers-ransac-failures/",
    "/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-opensfm-reconstruction-split-into-multiple-submodels/",
    "/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/resolving-vertical-datum-mismatch-in-gcp-heights/",
    "/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/fixing-cog-validation-errors-in-gdal/",
    "/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/",
  ],

  // Added in the maturity phase: five new topic areas, each with its own
  // in-depth guides beneath it.
  newTopics: [
    {
      url: "/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/",
      section: "core-photogrammetry-fundamentals-for-python-pipelines",
      blurb: "Run a fleet unattended: staged scheduling, memory-based admission control, resumable stages and durable run state.",
    },
    {
      url: "/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/",
      section: "automated-image-alignment-feature-matching-workflows",
      blurb: "Where a GPU actually helps, how to size work to device memory, and how to keep a CPU fallback that gives the same answer.",
    },
    {
      url: "/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/",
      section: "ground-control-point-optimization-coordinate-sync",
      blurb: "Turn a post-processed trajectory into centimetre-accurate camera stations, lever arm and epoch included.",
    },
    {
      url: "/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/",
      section: "dem-dsm-generation-raster-export-automation",
      blurb: "Contours, slope, aspect and hillshade from one smoothed surface, at an interval the measured accuracy supports.",
    },
    {
      url: "/dem-dsm-generation-raster-export-automation/tiling-and-serving-orthomosaics-as-xyz-tiles/",
      section: "dem-dsm-generation-raster-export-automation",
      blurb: "Publish a 40-gigapixel orthomosaic to a browser: the Web Mercator grid, the zoom range, and pyramid versus on-demand.",
    },
  ],
};
