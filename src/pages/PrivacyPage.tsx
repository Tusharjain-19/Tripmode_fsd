import { Link } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { Button, Card, Icon } from "@/components/UI";

const PRIVACY_PILLARS = [
  {
    icon: "my_location",
    title: "Live GPS Location",
    body: "Shared only with approved members of your active convoy room after explicit consent. All server GPS coordinates are automatically deleted when the convoy ends.",
  },
  {
    icon: "directions_car",
    title: "Driver Name, Vehicle & Chat",
    body: "Displayed to members of your convoy during the trip and removed on trip deletion or after 24-hour expiration.",
  },
  {
    icon: "qr_code_scanner",
    title: "Camera (QR Scanner)",
    body: "Used solely on your device to decode convoy invite QR codes. No photos or video frames are ever uploaded or stored.",
  },
  {
    icon: "shield_lock",
    title: "Device Token Security",
    body: "Guest session tokens are encrypted on Android using the hardware-backed Android Keystore and are never backed up to cloud backups.",
  },
];

export function PrivacyPage() {
  return (
    <Layout title="Privacy & Data Safety" back="/" maxWidth="max-w-[760px]">
      <div className="space-y-5">
        <Card className="p-5 sm:p-6 space-y-3 bg-primary-container/35 border border-primary/20">
          <div className="flex items-center gap-2.5 text-primary">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-container">
              <Icon name="verified_user" className="text-[20px]" />
            </span>
            <h2 className="text-[19px] font-medium text-on-surface">Trip Mode Privacy Policy</h2>
          </div>
          <p className="text-[13.5px] leading-5 text-on-surface-muted">
            Trip Mode is built for temporary convoy coordination. We collect only the minimum data
            needed to show your convoy on a shared map while a trip is active, with no third-party
            advertising SDKs or cross-app tracking.
          </p>
        </Card>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {PRIVACY_PILLARS.map((item) => (
            <Card key={item.title} className="p-4 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-container text-primary shrink-0">
                  <Icon name={item.icon} className="text-[17px]" />
                </span>
                <h3 className="text-[15px] font-medium text-on-surface">{item.title}</h3>
              </div>
              <p className="text-[13px] leading-5 text-on-surface-muted">{item.body}</p>
            </Card>
          ))}
        </div>

        <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-[15px] font-medium text-on-surface">Full Control Over Your Data</h3>
            <p className="text-[13px] leading-5 text-on-surface-muted">
              Pause location sharing anytime during a live trip, leave immediately, or delete saved
              summaries from Trip Summary.
            </p>
          </div>
          <Link to="/" className="shrink-0">
            <Button variant="tonal" className="w-full sm:w-auto">
              Back to Home
            </Button>
          </Link>
        </Card>
      </div>
    </Layout>
  );
}
