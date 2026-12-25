import {
  serviceKinds,
  type ProjectService,
  type ServiceKind,
} from "./environment";

// Apart from the kinds, which the settings page shows: a browser needs none of this.

const address = (
  kind: string,
  user: string,
  password: string,
  port: number,
  name: string,
) =>
  `${kind}://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:${port}/${encodeURIComponent(name)}`;

const gives: Record<
  ServiceKind,
  (port: number, environment: Record<string, string>) => Record<string, string>
> = {
  postgres: (port, e) => {
    const {
      POSTGRES_USER: user = "postgres",
      POSTGRES_PASSWORD: password = "",
    } = e;
    const name = e.POSTGRES_DB ?? user;
    return {
      DATABASE_URL: address("postgres", user, password, port, name),
      PGHOST: "127.0.0.1",
      PGPORT: String(port),
      PGUSER: user,
      PGPASSWORD: password,
      PGDATABASE: name,
    };
  },
  mysql: (
    port,
    { MYSQL_ROOT_PASSWORD: password = "", MYSQL_DATABASE: name = "" },
  ) => ({
    MYSQL_URL: address("mysql", "root", password, port, name),
    MYSQL_HOST: "127.0.0.1",
    MYSQL_PWD: password,
  }),
  redis: (port) => ({ REDIS_URL: `redis://127.0.0.1:${port}` }),
};

/** What the setup command and the agent find in their environment about the services. */
export const serviceVariables = (
  services: ProjectService[],
): Record<string, string> =>
  Object.fromEntries(
    services.flatMap((s) => {
      if (s.kind === "image") return [];
      const { port, environment } = serviceKinds[s.kind];
      return Object.entries(
        gives[s.kind](s.port ?? port, { ...environment, ...s.environment }),
      );
    }),
  );
