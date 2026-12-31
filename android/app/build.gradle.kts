import org.gradle.api.DefaultTask
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import java.io.File

plugins {
    id("com.android.application")
}

val archiveAssetsDir = layout.buildDirectory.dir("generated/archiveAssets")

val syncArchiveFormat = tasks.register<SyncArchiveFormatTask>("syncArchiveFormat") {
    sourceFile.set(rootProject.layout.projectDirectory.file("../档案格式.md"))
    outputDir.set(archiveAssetsDir)
}

android {
    namespace = "com.mylifeos.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.mylifeos.app"
        minSdk = 28
        targetSdk = 36
        versionCode = 2
        versionName = rootProject.file("../package.blood").readLines()
            .single { it.trimStart().startsWith("version:") }.substringAfter('"').substringBefore('"')
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(syncArchiveFormat) { it.outputDir }
    }
}

abstract class SyncArchiveFormatTask : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val sourceFile: RegularFileProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun run() {
        val out: File = outputDir.get().asFile
        out.listFiles()?.forEach { it.delete() }
        out.mkdirs()
        val input: File = sourceFile.get().asFile
        input.copyTo(File(out, input.name), overwrite = true)
    }
}

dependencies {
    implementation("org.bouncycastle:bcprov-jdk18on:1.82")
    testImplementation("junit:junit:4.13.2")
}
