import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ScanReport } from '../core/types.ts';
import { version } from '../core/version.ts';
import { authorityRefs } from './evidence.ts';

const sarifVersion = '2.1.0';

export function toSarif(reports: ScanReport[]) {
  const rules = new Map<string, { id: string; shortDescription: { text: string }; help: { text: string };
    properties: { tags: string[]; owaspAsi: string[]; owaspAst: string; mitreAtlas: string } }>();
  const results = reports.flatMap(report => report.hits.map(hit => {
    if (!rules.has(hit.ruleId)) {
      const { astRef, atlasRef } = authorityRefs(hit);
      const owaspAsi = hit.owaspRef.split(/\s*\/\s*/).filter(ref => /^(?:ASI)?\d{2}$/.test(ref))
        .map(ref => ref.startsWith('ASI') ? ref : 'ASI' + ref);
      rules.set(hit.ruleId, {
        id: hit.ruleId, shortDescription: { text: hit.plainReason }, help: { text: hit.fixAdvice },
        properties: { tags: [...new Set([...owaspAsi, astRef, atlasRef])], owaspAsi, owaspAst: astRef, mitreAtlas: atlasRef },
      });
    }
    const uri = pathToFileURL(resolve(report.sourcePath, hit.file)).href;
    return { ruleId: hit.ruleId, level: hit.severity === 'critical' || hit.severity === 'high' ? 'error' :
      hit.severity === 'medium' ? 'warning' : 'note', message: { text: hit.plainReason },
      locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: hit.line } } }] };
  }));
  const schema = 'https://docs.oasis-open.org/sarif/sarif/v' + sarifVersion + '/os/schemas/sarif-schema-' + sarifVersion + '.json';
  return { $schema: schema,
    version: sarifVersion, runs: [{ tool: { driver: { name: 'SkillGuard', version, rules: [...rules.values()] } }, results }] };
}
