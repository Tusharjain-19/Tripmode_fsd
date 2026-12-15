import { Link } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { Button, Card, Icon } from "@/components/UI";

export function NotFoundPage() {
  return (
    <Layout title="Page Not Found" back="/">
      <Card className="p-6 sm:p-8 text-center space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-surface-variant text-on-surface-muted">
          <Icon name="wrong_location" className="text-[28px]" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-[22px] font-medium text-on-surface">Destination not found</h2>
          <p className="text-[14px] text-on-surface-muted">
            The convoy link or page you requested does not exist.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Link to="/">
            <Button>Return home</Button>
          </Link>
          <Link to="/create">
            <Button variant="tonal">Start a convoy</Button>
          </Link>
        </div>
      </Card>
    </Layout>
  );
}
