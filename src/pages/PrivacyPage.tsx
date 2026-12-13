import { Layout } from "@/components/Layout";
import { Card, Icon } from "@/components/UI";

export function PrivacyPage() {
  return (
    <Layout title="Privacy & Data Safety" back="/">
      <div className="space-y-4">
        <Card className="space-y-3">
          <div className="flex items-center gap-2 text-primary">
            <Icon name="verified_user" className="text-[22px]" />
            <h2 className="text-[18px] font-medium text-on-surface">Trip Mode Privacy Policy</h2>
          </div>
          <p className="text-[13px] leading-5 text-on-surface-muted">
            Trip Mode is built for temporary convoy coordination. We collect only the minimum data
            needed to show your convoy on a shared map while a trip is active, with no third-party
            advertising SDKs or cross-app tracking.
          </p>
        </Card>

        <Card className="space-y-3 text-[13px] leading-5 text-on-surface-muted">
          <h3 className="text-[15px] font-medium text-on-surface">Data We Process</h3>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong className="text-on-surface">Live GPS Location:</strong> Shared only with
              approved members of your active convoy room after your explicit consent. All server
              GPS coordinates are automatically deleted when the convoy ends.
            </li>
            <li>
              <strong className="text-on-surface">Driver Name, Vehicle Label &amp; Chat:</strong>{" "}
              Displayed to members of your convoy during the trip and removed on trip deletion or
              after expiration.
            </li>
            <li>
              <strong className="text-on-surface">Camera (QR Scanner):</strong> Used solely on your
              device to decode convoy invite QR codes. No photos or video frames are uploaded or
              stored.
            </li>
            <li>
              <strong className="text-on-surface">Device Token Security:</strong> Guest session
              tokens are encrypted on Android using the hardware-backed Android Keystore and are
              never backed up to cloud backups.
            </li>
          </ul>
        </Card>

        <Card className="space-y-2 text-[13px] leading-5 text-on-surface-muted">
          <h3 className="text-[15px] font-medium text-on-surface">Your Controls</h3>
          <p>
            You can pause location sharing at any time during a live trip, leave a convoy
            immediately, or delete locally saved trip summaries from the Trip Summary screen.
          </p>
        </Card>
      </div>
    </Layout>
  );
}
