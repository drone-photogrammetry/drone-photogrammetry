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
    "/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/fixing-las-scale-and-offset-precision-loss/",
    "/multispectral-thermal-and-index-mapping-pipelines/troubleshooting-multispectral-and-thermal-failures/resolving-panel-detection-failures-in-calibration/",
  ],

  // Added in the authority phase: two new sections and the topic areas that
  // extend the existing ones, each with its own in-depth guides beneath it.
  newTopics: [
    {
      url: "/point-cloud-processing-and-3d-deliverables/",
      section: "point-cloud-processing-and-3d-deliverables",
      blurb: "A whole new section: classifying with PDAL, volumes and stockpiles, meshes and textures, change detection between epochs, and point cloud interchange.",
    },
    {
      url: "/multispectral-thermal-and-index-mapping-pipelines/",
      section: "multispectral-thermal-and-index-mapping-pipelines",
      blurb: "A whole new section: radiometric calibration, band alignment, vegetation indices with rasterio, and thermal orthomosaics that hold their values.",
    },
    {
      url: "/core-photogrammetry-fundamentals-for-python-pipelines/containerising-photogrammetry-workers-with-docker/",
      section: "core-photogrammetry-fundamentals-for-python-pipelines",
      blurb: "Reproducible workers: pinned images, GPU passthrough, bind mounts that do not surprise you, and memory limits that fail loudly.",
    },
    {
      url: "/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/",
      section: "automated-image-alignment-feature-matching-workflows",
      blurb: "Brown-Conrady models from a calibration flight, when to fix versus optimise intrinsics, rolling shutter, and diagnosing doming.",
    },
    {
      url: "/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/",
      section: "ground-control-point-optimization-coordinate-sync",
      blurb: "RMSE that means something: unbiased splits, blunder detection with a robust scale, and a machine-readable accuracy manifest.",
    },
    {
      url: "/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/",
      section: "dem-dsm-generation-raster-export-automation",
      blurb: "The last mile: STAC items derived from the raster, multipart uploads, range requests without a tile server, and versioned deliverables.",
    },
  ],
};
