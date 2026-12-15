import { dataDateLine, legalText, type Language, type Section } from '../../i18n/index.ts';
import { useDataTime } from '../../state/index.ts';
import { LegalDocument } from './legal-document.tsx';

/** The credits, with the day of the map data as an item of the list of data, right under the OpenStreetMap one. */
function withDataDate(sections: Section[], line: string): Section[] {
  return sections.map((section) => {
    const [first, ...rest] = section.blocks;
    if (section.id !== 'data' || !first || !('list' in first)) return section;
    const [osm, ...others] = first.list;
    return { ...section, blocks: [{ list: [osm, { text: line }, ...others] }, ...rest] };
  });
}

export function CreditsPage({ language }: { language: Language }) {
  const dataTime = useDataTime();
  const sections = legalText[language].credits;
  return (
    <LegalDocument
      testId="credits-page"
      sections={dataTime ? withDataDate(sections, dataDateLine(language, dataTime)) : sections}
    />
  );
}
