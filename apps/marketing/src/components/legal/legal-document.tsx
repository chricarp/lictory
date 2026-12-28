import { LegalOperator } from "@lictory/marketing/components/legal/legal-operator";
import {
  Article,
  MarketingPage,
  PageHeading,
  Prose,
  Table,
} from "@lictory/marketing/components/marketing/page";
import { legalVersion } from "@lictory/marketing/lib/site";

/** A table shown after a section's text; the first column is a name. */
type LegalTable = {
  caption: string;
  columns: string[];
  rows: string[][];
};

export type LegalSection = {
  id: string;
  title: string;
  body: string;
  table?: LegalTable;
};

export function LegalDocument({
  title,
  introduction,
  sections,
}: {
  title: string;
  introduction: string;
  sections: LegalSection[];
}) {
  return (
    <MarketingPage page="legal">
      <PageHeading title={title} lead={introduction}>
        <p className="page-date">
          Last updated:{" "}
          <time dateTime={legalVersion.date}>{legalVersion.label}</time>
        </p>
      </PageHeading>
      <Article label={`${title} contents`} contents={sections}>
        <LegalOperator />
        {sections.map(({ id, title, body, table }, index) => (
          <section key={id} id={id} className="legal-section">
            {/* Sections refer to each other by number. */}
            <h2 className="site-display">
              {index + 1}. {title}
            </h2>
            <Prose>{body}</Prose>
            {table ? (
              <Table
                caption={table.caption}
                columns={table.columns}
                rows={table.rows.map(([name, ...cells]) => [
                  <code key="name">{name}</code>,
                  ...cells,
                ])}
              />
            ) : null}
          </section>
        ))}
      </Article>
    </MarketingPage>
  );
}
