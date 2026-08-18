import { exportAudit } from "../src/lib/audit-export";

exportAudit()
  .then((result) => {
    console.log("audit export complete");
    console.log(JSON.stringify(result, null, 2));
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
