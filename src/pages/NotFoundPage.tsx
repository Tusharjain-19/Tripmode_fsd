import { Link } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { Button, Card, Icon } from "@/components/UI";

export function NotFoundPage() {
  return (
    <Layout title="Page Not Found" back="/">
      <Card className="p-6 text-center space-y-4">
        <Icon name="wrong_location" className="text-[48px] text-on-surface-muted mx-auto block" />
        <h2 className="text-[22px] font-medium">Destination not found</h2>
        <p className="text-[14px] text-on-surface-muted">The page you requested does not exist.</p>
        <Link to="/" className="inline-block">
          <Button>Return home</Button>
        </Link>
      </Card>
    </Layout>
  );
}
