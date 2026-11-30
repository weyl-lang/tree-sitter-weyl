// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "TreeSitterWeyl",
    products: [
        .library(name: "TreeSitterWeyl", targets: ["TreeSitterWeyl"]),
    ],
    targets: [
        .target(
            name: "TreeSitterWeyl",
            path: "bindings/swift/TreeSitterWeyl",
            sources: ["weyl.h"],
            publicHeadersPath: "."
        ),
    ],
    cLanguageStandard: .c11
)
