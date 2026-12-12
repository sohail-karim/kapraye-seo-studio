import type { LoaderFunctionArgs } from "react-router";
import { useEffect, useState } from "react";
import { redirect, Form, useLoaderData, useLocation, useNavigate } from "react-router";

import { login } from "../../shopify.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  // Inside Shopify admin the frame always carries shop/host/embedded. Send it into the app.
  if (url.searchParams.get("shop") || url.searchParams.get("embedded") === "1" || url.searchParams.get("host")) {
    throw redirect(`/app?${url.searchParams.toString()}`); // React Router adds the sub-path
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const location = useLocation();
  const [embedded, setEmbedded] = useState(false);

  // Pressing Back from an app page inside Shopify admin can land the frame on "/" without the
  // shop parameters, which used to show this login form. Inside admin, go straight to the app.
  useEffect(() => {
    let inFrame = false;
    try {
      inFrame = window.top !== window.self;
    } catch {
      inFrame = true;
    }
    if (inFrame) {
      setEmbedded(true);
      navigate(`/app${location.search}`, { replace: true });
    }
  }, [navigate, location.search]);

  if (embedded) return null;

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
