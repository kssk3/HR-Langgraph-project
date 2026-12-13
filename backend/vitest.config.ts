import { defineConfig } from 'vitest/config';
import { createRoadmapReporter } from './scripts/roadmap-reporter.js';

const roadmapReporter = createRoadmapReporter();

export default defineConfig(roadmapReporter
  ? { test: { reporters: ['default', roadmapReporter] } }
  : {});
