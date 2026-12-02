import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell

cs_code = '''
cat << 'EOF' > /tmp/create_super_admin.py
import boto3, time

ssm = boto3.client("ssm", region_name="ap-southeast-2")

node_script = """
const { PrismaClient } = require('/app/packages/db/dist/index.js');
const crypto = require("crypto");
const prisma = new PrismaClient();

async function main() {
  const email = "vitcarpool.app@gmail.com";
  console.log("Checking if user exists:", email);

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log("User exists, updating role to SUPER_ADMIN...");
    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: {
        role: "SUPER_ADMIN",
        audience: null,
        verificationStatus: "VERIFIED",
        verifiedAt: existing.verifiedAt || new Date()
      }
    });
    console.log("SUCCESS_UPDATED:", JSON.stringify(updated));
  } else {
    console.log("Creating new SUPER_ADMIN user...");
    const created = await prisma.user.create({
      data: {
        authUserId: crypto.randomUUID(),
        email: email,
        fullName: "VIT Carpool Admin",
        role: "SUPER_ADMIN",
        audience: null,
        verificationStatus: "VERIFIED",
        verificationMethod: "ADMIN_OVERRIDE",
        verifiedAt: new Date()
      }
    });
    console.log("SUCCESS_CREATED:", JSON.stringify(created));
  }
}

main()
  .catch(err => { console.error("NODE_ERROR:", err); process.exit(1); })
  .finally(() => prisma.$disconnect());
"""

# Base64 encode the node script to safely pass through bash and docker
import base64
b64_node = base64.b64encode(node_script.encode("utf-8")).decode("ascii")

ec2_cmd = f"docker exec vit_carpool_api node -e \\"const b64 = '{b64_node}'; eval(Buffer.from(b64, 'base64').toString('utf8'));\\""

res = ssm.send_command(
    InstanceIds=["i-05f093ca0e4468d34"],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": [ec2_cmd]},
    TimeoutSeconds=60
)
cmd_id = res["Command"]["CommandId"]

for _ in range(20):
    time.sleep(2)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId="i-05f093ca0e4468d34")
    if inv["Status"] in ["Success", "Failed"]:
        print("SSM_STATUS:", inv["Status"])
        print("STDOUT:", inv.get("StandardOutputContent"))
        print("STDERR:", inv.get("StandardErrorContent"))
        break
EOF
python3 /tmp/create_super_admin.py
'''

print(exec_in_cloudshell(cs_code, wait_sec=12))
