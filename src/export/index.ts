/**
 * src/export — import/export of genomes, diagrams, meshes, tables, replays and
 * experiment snapshots. All functions are pure (no DOM) except `downloadFile`.
 */
export { DISCLAIMER_SHORT, DISCLAIMER_STL } from './disclaimer';
export { escapeXml, safeJsonParse } from './util';
export {
  exportGenomeJson, importGenomeJson, validateGenomeStructure, GENOME_FILE_KIND, GENOME_JSON_MAX_BYTES,
  type GenomeImportResult, type GenomeFileEnvelope,
} from './genomeJson';
export { genomeToSvg, type SvgOptions } from './svg';
export { genomeToGlb, replayToGlb, readGlb, type GlbOptions, type ReplayGlbOptions, type GltfJson } from './gltf';
export { genomeToStl, genomeToStlZip, genomeToSolids, meshesToStl, type StlOptions, type PartSolid } from './stl';
export { resultsToCsv, rowsToCsv, generationHistoryToCsv, resultRow, csvCell, type CsvRow, type CsvCell } from './csv';
export { encodeReplay, decodeReplay, REPLAY_LIMITS, type ReplayDecodeResult } from './replay';
export {
  encodeSnapshot, decodeSnapshot, SNAPSHOT_LIMITS,
  type ExperimentSnapshot, type SnapshotDecodeResult, type SnapshotGalleryEntry, type SnapshotMeta,
} from './snapshot';
export {
  partOutline, partArea, partMass, genomeMass, extrudeWatertight, extrudeShaded, triangulate, meshVolume, manifoldReport,
  type IndexedMesh, type ShadedMesh,
} from './geometry';
export { downloadFile, MIME } from './download';
