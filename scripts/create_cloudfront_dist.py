import boto3
import json
import time

def main():
    print("STEP 1: Retrieve SSM secret in process memory")
    ssm = boto3.client("ssm", region_name="ap-southeast-2")
    p = ssm.get_parameter(Name="/vit-carpool/production/CLOUDFRONT_ORIGIN_SECRET", WithDecryption=True)
    secret_val = p["Parameter"]["Value"]
    print(f"SECRET_RETRIEVED: length={len(secret_val)}")

    cf = boto3.client("cloudfront")

    origin_id = "vit-carpool-ec2-origin"
    origin_domain = "ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com"

    caching_disabled_policy_id = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    caching_optimized_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"
    all_viewer_request_policy_id = "216adef6-5c7f-47e4-b989-5492eafa07d3"

    caller_reference = f"vit-carpool-staging-{int(time.time())}"

    all_methods = {
        "Quantity": 7,
        "Items": ["GET", "HEAD", "POST", "PUT", "PATCH", "OPTIONS", "DELETE"],
        "CachedMethods": {
            "Quantity": 2,
            "Items": ["GET", "HEAD"]
        }
    }

    read_methods = {
        "Quantity": 2,
        "Items": ["GET", "HEAD"],
        "CachedMethods": {
            "Quantity": 2,
            "Items": ["GET", "HEAD"]
        }
    }

    def make_dynamic_behavior(path_pattern):
        return {
            "PathPattern": path_pattern,
            "TargetOriginId": origin_id,
            "ViewerProtocolPolicy": "https-only",
            "AllowedMethods": all_methods,
            "Compress": True,
            "CachePolicyId": caching_disabled_policy_id,
            "OriginRequestPolicyId": all_viewer_request_policy_id
        }

    cache_behaviors = [
        make_dynamic_behavior("/api/*"),
        make_dynamic_behavior("/socket.io/*"),
        make_dynamic_behavior("/tracking*"),
        make_dynamic_behavior("/uploads*"),
        make_dynamic_behavior("/health"),
        make_dynamic_behavior("/sw.js"),
        {
            "PathPattern": "/assets/*",
            "TargetOriginId": origin_id,
            "ViewerProtocolPolicy": "redirect-to-https",
            "AllowedMethods": read_methods,
            "Compress": True,
            "CachePolicyId": caching_optimized_policy_id
        }
    ]

    distribution_config = {
        "CallerReference": caller_reference,
        "Comment": "VIT Chennai Carpool Staging Distribution",
        "Enabled": True,
        "Origins": {
            "Quantity": 1,
            "Items": [
                {
                    "Id": origin_id,
                    "DomainName": origin_domain,
                    "CustomHeaders": {
                        "Quantity": 1,
                        "Items": [
                            {
                                "HeaderName": "X-Origin-Verify",
                                "HeaderValue": secret_val
                            }
                        ]
                    },
                    "CustomOriginConfig": {
                        "HTTPPort": 80,
                        "HTTPSPort": 443,
                        "OriginProtocolPolicy": "http-only",
                        "OriginSslProtocols": {
                            "Quantity": 1,
                            "Items": ["TLSv1.2"]
                        },
                        "OriginReadTimeout": 30,
                        "OriginKeepaliveTimeout": 5
                    }
                }
            ]
        },
        "DefaultCacheBehavior": {
            "TargetOriginId": origin_id,
            "ViewerProtocolPolicy": "redirect-to-https",
            "AllowedMethods": all_methods,
            "Compress": True,
            "CachePolicyId": caching_disabled_policy_id
        },
        "CacheBehaviors": {
            "Quantity": len(cache_behaviors),
            "Items": cache_behaviors
        },
        "PriceClass": "PriceClass_All",
        "ViewerCertificate": {
            "CloudFrontDefaultCertificate": True
        },
        "HttpVersion": "http2and3"
    }

    print("STEP 2: Calling CloudFront CreateDistribution API...")
    dist = cf.create_distribution(DistributionConfig=distribution_config)
    dist_data = dist["Distribution"]
    dist_id = dist_data["Id"]
    dist_domain = dist_data["DomainName"]
    dist_status = dist_data["Status"]
    arn = dist_data["ARN"]
    print("SUCCESS: Distribution created successfully!")
    print(f"DISTRIBUTION_ID: {dist_id}")
    print(f"DOMAIN_NAME: {dist_domain}")
    print(f"STATUS: {dist_status}")
    print(f"ARN: {arn}")

if __name__ == "__main__":
    main()

