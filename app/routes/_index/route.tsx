import type { LoaderFunctionArgs } from "react-router";
import { redirect, Form, useLoaderData } from "react-router";

import { login } from "../../shopify.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`); // React Router adds the sub-path
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Kapraye SEO Studio</h1>
        <p className={styles.text}>
          Finds and fixes SEO problems across the Kapraye store, with AI or templates.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Scan</strong>. Checks every product, collection and page for SEO problems.
          </li>
          <li>
            <strong>Fix</strong>. Writes meta descriptions, titles and alt text with any AI provider, or templates.
          </li>
          <li>
            <strong>Undo</strong>. Every change is logged and can be reversed.
          </li>
        </ul>
      </div>
    </div>
  );
}
