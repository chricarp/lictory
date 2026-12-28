import { legalOperator } from "@lictory/marketing/lib/site";

// Who runs the websites (the controller in the privacy notice) and how to
// reach them, shown at the top of both legal pages.
export function LegalOperator() {
  return (
    <section
      aria-label="Website operator and privacy contact"
      className="page-field legal-operator"
    >
      <h2>Website operator and privacy contact</h2>
      <dl>
        <div>
          <dt>Operator (controller)</dt>
          <dd>
            {legalOperator.name}, {legalOperator.description}
          </dd>
        </div>
        <div>
          <dt>Email for privacy and legal requests</dt>
          <dd>
            <a href={`mailto:${legalOperator.email}`}>{legalOperator.email}</a>
          </dd>
        </div>
      </dl>
    </section>
  );
}
